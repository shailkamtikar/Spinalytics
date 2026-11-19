"""Measures a spine picture. Pixels in, millimetres and degrees out: no AI and no network.

What it expects (the style of the synthetic sample images, documented in docs/IMAGE_INPUT.md):
  * each spine view sits in a dark rectangle, vertebral bodies are the bright grey shapes, discs are darker;
  * a sagittal view (anterior on the left) and, optionally, a coronal view (image left is the patient's right);
  * a cyan vertical ruler with a tick every 1 cm in each view, which gives the scale;
  * 24 bodies from C2 to S1 in each view.
Real clinical MRI would need a trained segmentation model; this engine does not claim to read those.
"""
from __future__ import annotations

import io
import math
from dataclasses import dataclass, field

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

from app import anatomy

LEVELS = ("C2",) + anatomy.VERTEBRAE + ("S1",)  # 24 bodies, top to bottom
MAX_SIDE = 3200
MIN_AREA = 200


class ImageProblem(Exception):
    """The file could not be opened as an image."""


@dataclass
class View:
    kind: str  # sagittal | coronal
    bbox: tuple[int, int, int, int]
    px_per_mm: float
    quads: dict[str, np.ndarray] = field(default_factory=dict)  # level -> 4x2 array in image px: SA, SP, IP, IA
    issues: list[str] = field(default_factory=list)


@dataclass
class EngineResult:
    width: int
    height: int
    views: list[View]
    measurements: dict[str, float]
    issues: list[str]


def load(raw: bytes) -> tuple[np.ndarray, float]:
    """RGB uint8 array and the factor by which it was shrunk (1.0 if not)."""
    try:
        Image.MAX_IMAGE_PIXELS = 60_000_000
        img = Image.open(io.BytesIO(raw))
        img.load()
        img = img.convert("RGB")
    except Exception as exc:  # corrupt, truncated or too large
        raise ImageProblem("The image could not be opened.") from exc
    k = min(1.0, MAX_SIDE / max(img.size))
    if k < 1.0:
        img = img.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS)
    return np.asarray(img), k


def _gray(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    a = rgb.astype(np.float32)
    spread = a.max(axis=2) - a.min(axis=2)
    return a.mean(axis=2), spread


def find_viewports(rgb: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Large, mostly dark, neutral rectangles. Returned left to right, then top to bottom."""
    g, spread = _gray(rgb)
    dark = (g < 135) & (spread < 30)  # background and soft tissue; bone and the light page are brighter
    dark = ndi.binary_opening(ndi.binary_closing(dark, iterations=2), iterations=3)  # opening cuts the thin anti-aliased rows that can join two neighbouring views
    lab, n = ndi.label(dark)
    out = []
    for i, sl in enumerate(ndi.find_objects(lab), start=1):
        if sl is None:
            continue
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        fill = (lab[sl] == i).sum() / (h * w)
        if min(h, w) >= 250 and fill >= 0.4:
            out.append((sl[1].start, sl[0].start, sl[1].stop, sl[0].stop))
    return sorted(out, key=lambda b: (round(b[0] / 200), b[1]))


def find_scale(crop: np.ndarray) -> float | None:
    """Pixels per centimetre from a cyan ruler with ticks every 1 cm, or None."""
    a = crop.astype(np.int16)
    # tolerant of JPEG: compression smears thin coloured lines towards grey
    mask = (a[..., 0] < 140) & (a[..., 1] > 120) & (a[..., 2] > 120) & ((a[..., 1] - a[..., 0]) > 55) & (np.abs(a[..., 1] - a[..., 2]) < 70)
    cols = mask.sum(axis=0)
    if cols.max() < 100:
        return None
    near = np.flatnonzero(cols >= 0.7 * cols.max())
    x = int(near[len(near) // 2])  # the middle of the (possibly smeared) ruler line
    if x < 16:
        return None
    ticks = mask[:, x - 14 : x - 3].sum(axis=1) >= 6
    line_rows = np.flatnonzero(mask[:, x])
    ticks[: line_rows.min()] = False  # the "1 cm" caption above the ruler is not a tick
    ticks[line_rows.max() + 1 :] = False
    rows = np.flatnonzero(ticks)
    if rows.size < 6:
        return None
    groups = np.split(rows, np.flatnonzero(np.diff(rows) > 2) + 1)
    centres = np.array([g.mean() for g in groups])
    if len(centres) < 6:
        return None
    idx = np.arange(len(centres))
    slope, icpt = np.polyfit(idx, centres, 1)
    if slope <= 3 or np.abs(centres - (slope * idx + icpt)).max() > 1.5:
        return None
    return float(slope)


def _extreme_quad(pts: np.ndarray) -> np.ndarray:
    """Four corner points of a roughly four-sided shape: the extremes along two perpendicular diagonals, orientation chosen for the largest area."""
    best, best_area = None, -1.0
    for deg in range(0, 90, 2):
        a = math.radians(deg)
        dirs = np.array([[math.cos(a + k * math.pi / 2), math.sin(a + k * math.pi / 2)] for k in range(4)])
        quad = np.array([pts[int(np.argmax(pts @ d))] for d in dirs])
        x, y = quad[:, 0], quad[:, 1]
        area = 0.5 * abs(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))
        if area > best_area:
            best, best_area = quad, area
    return best


def _assign_corners(quad: np.ndarray, centre: np.ndarray, down: np.ndarray) -> np.ndarray:
    """Order as SA, SP, IP, IA: the two corners furthest along the local spine direction are the inferior ones; within each pair the left one comes first."""
    right = np.array([down[1], -down[0]])
    u = (quad - centre) @ right
    v = (quad - centre) @ down
    top = np.argsort(v)[:2]
    bottom = np.argsort(v)[2:]
    sa, sp = sorted(top, key=lambda k: u[k])
    ia, ip = sorted(bottom, key=lambda k: u[k])
    return quad[[sa, sp, ip, ia]].astype(float)


def _fit_line(points: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    if len(points) < 8:
        return None
    for _ in range(2):
        m = points.mean(axis=0)
        _, _, vt = np.linalg.svd(points - m, full_matrices=False)
        d = vt[0]
        resid = np.abs((points - m) @ np.array([-d[1], d[0]]))
        keep = resid <= max(2.5 * resid.std(), 0.4)
        if keep.all() or keep.sum() < 8:
            break
        points = points[keep]
    m = points.mean(axis=0)
    _, _, vt = np.linalg.svd(points - m, full_matrices=False)
    return m, vt[0]


def _intersect(l1, l2) -> np.ndarray | None:
    (p, d), (q, e) = l1, l2
    det = d[0] * -e[1] - d[1] * -e[0]
    if abs(det) < 1e-6:
        return None
    t = ((q[0] - p[0]) * -e[1] - (q[1] - p[1]) * -e[0]) / det
    return p + t * d


def _refine(g: np.ndarray, corners: np.ndarray, centre: np.ndarray) -> np.ndarray:
    """Sub-pixel corners: sample intensity profiles across each side, find the 50 % crossing, fit a line per side, intersect."""
    lines = []
    for k in range(4):
        a, b = corners[k], corners[(k + 1) % 4]
        length = float(np.linalg.norm(b - a))
        if length < 6:
            return corners
        t = (b - a) / length
        nrm = np.array([t[1], -t[0]])
        if np.dot(nrm, (a + b) / 2 - centre) < 0:
            nrm = -nrm
        us = np.arange(-4.5, 4.51, 0.25)
        pts = []
        for s in np.arange(0.15 * length, 0.85 * length, 1.2):
            p = a + t * s
            xs, ys = p[0] + nrm[0] * us, p[1] + nrm[1] * us
            prof = ndi.map_coordinates(g, [ys, xs], order=1, mode="nearest")
            inside = prof[(us >= -4.0) & (us <= -2.0)].mean()
            outside = prof[(us >= 2.0) & (us <= 3.5)].mean()
            if inside - outside < 40:
                continue
            level = (inside + outside) / 2
            above = np.flatnonzero((prof[:-1] >= level) & (prof[1:] < level))
            if above.size == 0:
                continue
            i = above[np.argmin(np.abs(us[above]))]
            u = us[i] + (prof[i] - level) / (prof[i] - prof[i + 1]) * (us[i + 1] - us[i])
            pts.append(p + nrm * u)
        line = _fit_line(np.array(pts)) if pts else None
        if line is None:
            return corners
        lines.append(line)
    out = []
    for k in range(4):
        c = _intersect(lines[(k - 1) % 4], lines[k])
        if c is None or np.linalg.norm(c - corners[k]) > 6:
            return corners
        out.append(c)
    return np.array(out)


def _compact(mask: np.ndarray, lab: np.ndarray, i: int) -> bool:
    """Bodies are compact; spinal fluid, ribs and muscle bands are long and thin."""
    ys, xs = np.nonzero(lab == i)
    if xs.size < MIN_AREA:
        return False
    c = np.cov(np.stack([xs, ys]))
    ev = np.linalg.eigvalsh(c)
    return ev[0] > 0 and math.sqrt(ev[0] / ev[1]) >= 0.28


def _kind(thetas: list[float]) -> str:
    """A sagittal view bends a lot from one end plate to the next (kyphosis and lordosis, well over 60 degrees in total); a coronal view stays close to straight."""
    bend = sum(abs((thetas[k + 1] - thetas[k] + 180.0) % 360.0 - 180.0) for k in range(len(thetas) - 1))
    return "sagittal" if bend >= 60.0 else "coronal"


def _measure_view(crop: np.ndarray, origin: tuple[int, int]) -> View | None:
    scale_cm = find_scale(crop)
    g, spread = _gray(crop)
    coloured = ndi.binary_dilation(spread > 30, iterations=3)  # arrows, labels and the ruler, plus the smear JPEG leaves around them
    g = np.where(coloured, 0.0, g)
    gs = ndi.gaussian_filter(g, 0.8)
    bright = gs[gs > 120]
    if bright.size < 2000:
        return None
    view = View("unknown", (origin[0], origin[1], origin[0] + crop.shape[1], origin[1] + crop.shape[0]), (scale_cm or 0) / 10.0)
    if scale_cm is None:
        view.issues.append(f"A spine view has no 1 cm ruler, so its pixels cannot be converted to millimetres.")
        return view
    body_level = float(np.percentile(bright, 75))
    mask = gs > 0.65 * body_level
    lab, n = ndi.label(mask)
    if n == 0:
        view.issues.append(f"No vertebral bodies were found in this view.")
        return view
    idx = np.arange(1, n + 1)
    areas = ndi.sum(mask, lab, idx)
    order = [int(i) for i in idx[np.argsort(-areas)] if areas[i - 1] >= MIN_AREA and _compact(mask, lab, int(i))]
    if len(order) < len(LEVELS):
        view.issues.append(f"Found {len(order)} vertebral bodies in this view; {len(LEVELS)} (C2 to S1) are needed.")
        return view
    keep = order[:40]
    cents = {i: np.array(ndi.center_of_mass(mask, lab, i))[::-1] for i in keep}  # x, y
    keep.sort(key=lambda i: cents[i][1])
    while len(keep) > len(LEVELS):  # drop whatever does not sit on the line of the spine: soft-tissue blobs, text, markers
        xs = np.array([cents[i][0] for i in keep])
        score = np.zeros(len(keep))
        for k in range(len(keep)):
            if 0 < k < len(keep) - 1:
                score[k] = abs(xs[k] - (xs[k - 1] + xs[k + 1]) / 2)
            elif k == 0:
                score[k] = abs(xs[0] - (2 * xs[1] - xs[2]))
            else:
                score[k] = abs(xs[-1] - (2 * xs[-2] - xs[-3]))
        keep.pop(int(score.argmax()))
    cs = [cents[i] for i in keep]
    g_fine = ndi.gaussian_filter(g, 0.5)
    first: list[np.ndarray | None] = []
    for j, i in enumerate(keep):
        p, q = cs[max(j - 1, 0)], cs[min(j + 1, len(cs) - 1)]
        down = q - p
        norm = np.linalg.norm(down)
        if norm == 0:
            first.append(None)
            continue
        down = down / norm
        if down[1] < 0:
            down = -down
        comp = lab == i
        edge = comp & ~ndi.binary_erosion(comp)
        ys, xs = np.nonzero(edge)
        first.append(_assign_corners(_extreme_quad(np.stack([xs, ys], axis=1).astype(float)), cs[j], down))
    view.kind = _kind([_theta(f) for f in first])
    refined = [_refine(g_fine, f, cs[j]) for j, f in enumerate(first)]
    th = [_theta(q) for q in refined]
    for j in range(len(th)):  # one end plate turned far away from its neighbours means a corner was misread
        nb = [th[k] for k in (j - 1, j + 1) if 0 <= k < len(th)]
        if abs(_wrap(th[j] - float(np.mean(nb)))) > 30:
            view.issues.append(f"The corners of {LEVELS[j]} could not be read reliably, so this view was not measured. A clearer or larger image may help.")
            return view
    for j, q in enumerate(refined):
        view.quads[LEVELS[j]] = q + np.array(origin, dtype=float)
    return view


def _theta(q: np.ndarray) -> float:
    v = q[1] - q[0]
    return math.degrees(math.atan2(-v[1], v[0]))


def _wrap(a: float) -> float:
    return (a + 180.0) % 360.0 - 180.0


def _values(view: View) -> tuple[dict[str, float], list[str]]:
    """Millimetres and degrees from the corner points of one view."""
    out: dict[str, float] = {}
    notes: list[str] = []
    s = view.px_per_mm
    if s <= 0 or len(view.quads) < len(LEVELS):
        return out, notes
    q = view.quads
    dist = lambda a, b: float(np.linalg.norm(a - b)) / s
    sag = view.kind == "sagittal"

    def put(col: str, val: float, lo: float, hi: float) -> None:
        if lo <= val <= hi:
            out[col] = round(val, 2)
        else:
            notes.append(f"{col} measured {val:.1f}, which is outside {lo} to {hi}; it was left out.")

    for lv in anatomy.VERTEBRAE:
        SA, SP, IP, IA = q[lv]
        a, p = dist(SA, IA), dist(SP, IP)
        across = (dist(SA, SP) + dist(IA, IP)) / 2
        if sag:
            put(f"{lv}_vertebral_body_height_anterior_mm", a, 3, 80)
            put(f"{lv}_vertebral_body_height_posterior_mm", p, 3, 80)
            put(f"{lv}_vertebral_body_depth_mm", across, 8, 90)
        else:  # image left is the patient's right
            put(f"{lv}_vertebral_body_height_right_mm", a, 3, 80)
            put(f"{lv}_vertebral_body_height_left_mm", p, 3, 80)
            put(f"{lv}_vertebral_body_width_mm", across, 8, 110)
    th = [_theta(q[lv]) for lv in LEVELS]
    for j in range(len(LEVELS) - 1):
        a, b = LEVELS[j], LEVELS[j + 1]
        ang = _wrap(th[j + 1] - th[j])
        if sag:
            mid_inf = (q[a][2] + q[a][3]) / 2
            mid_sup = (q[b][0] + q[b][1]) / 2
            put(f"{a}_{b}_disc_height_mm", dist(mid_inf, mid_sup), 0.5, 40)
            put(f"{a}_{b}_segmental_sagittal_angle_deg", ang, -60, 60)
        else:
            put(f"{a}_{b}_segmental_coronal_angle_deg", ang, -40, 40)
    if sag:
        ix = {lv: k for k, lv in enumerate(LEVELS)}
        put("cervical_sagittal_angle_C2_C7_deg", _wrap(th[ix["C7"]] - th[ix["C2"]]), -80, 120)
        put("thoracic_sagittal_angle_T1_T12_deg", _wrap(th[ix["T12"]] - th[ix["T1"]]), -140, 40)
        put("lumbar_sagittal_angle_L1_S1_deg", _wrap(th[ix["S1"]] - th[ix["L1"]]), -20, 140)
    return out, notes


def measure(raw: bytes) -> EngineResult:
    rgb, k = load(raw)
    h, w = rgb.shape[:2]
    boxes = find_viewports(rgb)
    views: list[View] = []
    issues: list[str] = []
    for x0, y0, x1, y1 in boxes:
        v = _measure_view(rgb[y0:y1, x0:x1], (x0, y0))
        if v is not None:
            views.append(v)
    if not views:
        issues.append("No spine views were found. The engine looks for MRI-style views on a dark background with a 1 cm ruler.")
    measurements: dict[str, float] = {}
    seen: set[str] = set()
    for v in views:
        if not v.quads:
            continue
        if v.kind in seen:
            v.issues.append(f"A second {v.kind} view was ignored.")
            continue
        seen.add(v.kind)
        vals, notes = _values(v)
        measurements.update(vals)
        v.issues.extend(notes)
    if k < 1.0:  # report geometry in the coordinates of the original image
        for v in views:
            v.bbox = tuple(int(c / k) for c in v.bbox)  # type: ignore[assignment]
            v.quads = {lv: q / k for lv, q in v.quads.items()}
        w, h = round(w / k), round(h / k)
    for v in views:
        issues.extend(v.issues)
    return EngineResult(w, h, views, measurements, issues)
