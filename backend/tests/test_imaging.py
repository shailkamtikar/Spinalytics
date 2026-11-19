"""The measurement engine against the committed synthetic images: pixels in, numbers out, compared with the values the pictures were drawn from."""
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from app.imaging import engine
from app.schemas.analysis import AnalyzeRequest
from app.services import analysis_service

SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
PAIRS = [
    ("mri_case1.png", "case_01_healthy_like_profile"),
    ("mri_case2.png", "case_02_localized_height_deviation"),
    ("report_with_scan_case6.png", "case_06_mixed_feature_deviation"),
]


@pytest.fixture(scope="module")
def measured():
    return {f: engine.measure((SAMPLES / f).read_bytes()) for f, _ in PAIRS}


def _case(cases, cid):
    return next(c for c in cases if c["case_id"] == cid)


@pytest.mark.parametrize("name,cid", PAIRS)
def test_every_value_is_measured_and_close(measured, cases, name, cid):
    res, truth = measured[name], _case(cases, cid)["measurements"]
    assert sorted(v.kind for v in res.views) == ["coronal", "sagittal"] and all(len(v.quads) == 24 for v in res.views)
    assert len(res.measurements) == 204 and res.issues == []
    mm = [abs(v - truth[k]) for k, v in res.measurements.items() if k.endswith("_mm")]
    deg = [abs(v - truth[k]) for k, v in res.measurements.items() if k.endswith("_deg")]
    assert np.mean(mm) < 0.3 and max(mm) < 0.9  # a few tenths of a millimetre
    assert np.mean(deg) < 0.8 and max(deg) < 2.5  # within a degree or two


@pytest.mark.parametrize("name,cid", PAIRS)
def test_the_decision_matches_the_one_from_the_true_values(measured, cases, name, cid):
    c = _case(cases, cid)
    a = analysis_service.analyze(AnalyzeRequest(source="image", person=c["person"], measurements=measured[name].measurements))
    b = analysis_service.analyze(AnalyzeRequest(source="sample", person=c["person"], measurements=c["measurements"]))
    assert a.overall.state == b.overall.state
    sa, sb = {l.level: l.status for l in a.statistical.levels}, {l.level: l.status for l in b.statistical.levels}
    assert sum(sa[k] != sb[k] for k in sb) <= 3  # only levels sitting right at a threshold may move


def test_a_report_page_with_the_scan_inside_is_found_among_the_text(measured):
    views = measured["report_with_scan_case6.png"].views
    assert len(views) == 2 and all(v.bbox[1] > 1000 for v in views)  # both pictures are in the lower half of the page


def test_scale_comes_from_the_ruler_not_the_image_size(measured):
    assert {round(v.px_per_mm, 2) for v in measured["mri_case1.png"].views} == {2.1}
    assert {round(v.px_per_mm, 2) for v in measured["mri_case2.png"].views} == {1.95}


def test_a_picture_without_a_ruler_is_not_guessed(tmp_path):
    img = Image.open(SAMPLES / "mri_case1.png").convert("RGB")
    a = np.asarray(img).copy()
    cyan = (a[..., 0] < 90) & (a[..., 1] > 150) & (a[..., 2] > 150)
    a[cyan] = (14, 14, 14)
    out = tmp_path / "no_ruler.png"
    Image.fromarray(a).save(out)
    res = engine.measure(out.read_bytes())
    assert res.measurements == {} and any("ruler" in i for i in res.issues)


def test_text_only_pages_and_other_pictures_give_nothing():
    res = engine.measure((SAMPLES / "report_case1.png").read_bytes())
    assert res.views == [] and res.measurements == {} and res.issues


@pytest.mark.parametrize("quality", [85, 70])
def test_a_jpeg_copy_measures_just_as_well(tmp_path, cases, quality):
    out = tmp_path / "copy.jpg"
    Image.open(SAMPLES / "mri_case2.png").convert("RGB").save(out, quality=quality)
    res = engine.measure(out.read_bytes())
    truth = _case(cases, "case_02_localized_height_deviation")["measurements"]
    assert len(res.measurements) == 204
    assert np.mean([abs(v - truth[k]) for k, v in res.measurements.items() if k.endswith("_mm")]) < 0.35


def test_a_badly_compressed_picture_gives_good_numbers_or_none(tmp_path, cases):
    out = tmp_path / "bad.jpg"
    Image.open(SAMPLES / "mri_case2.png").convert("RGB").save(out, quality=40)
    res = engine.measure(out.read_bytes())
    truth = _case(cases, "case_02_localized_height_deviation")["measurements"]
    mm = [abs(v - truth[k]) for k, v in res.measurements.items() if k.endswith("_mm")]
    assert not mm or np.mean(mm) < 0.5  # never confident-looking garbage
    assert res.measurements or res.issues


def _resized(tmp_path, factor):
    img = Image.open(SAMPLES / "mri_case1.png").convert("RGB")
    out = tmp_path / f"r{factor}.png"
    img.resize((int(img.width * factor), int(img.height * factor)), Image.LANCZOS).save(out)
    return engine.measure(out.read_bytes())


def test_a_slightly_smaller_picture_gives_the_same_millimetres(tmp_path, cases):
    res = _resized(tmp_path, 0.9)
    truth = _case(cases, "case_01_healthy_like_profile")["measurements"]
    assert len(res.measurements) >= 200 and all(abs(v.px_per_mm - 1.89) < 0.03 for v in res.views)  # the scale follows the ruler
    assert np.mean([abs(v - truth[k]) for k, v in res.measurements.items() if k.endswith("_mm")]) < 0.45


def test_a_picture_too_small_to_resolve_the_discs_is_refused_not_guessed(tmp_path, cases):
    res = _resized(tmp_path, 0.6)
    truth = _case(cases, "case_01_healthy_like_profile")["measurements"]
    mm = [abs(v - truth[k]) for k, v in res.measurements.items() if k.endswith("_mm")]
    assert not mm or np.mean(mm) < 0.6
    assert res.measurements or res.issues


def test_not_an_image():
    with pytest.raises(engine.ImageProblem):
        engine.measure(b"definitely not an image")
