"""Image input. Two independent routes so numbers can appear at once:

* ``/api/measure-image``: the measurement engine (no AI, no third party). Pixels become millimetres and degrees.
* ``/api/read-context``: Gemini reads the text of a clinical report (age, history, symptoms). Optional.

Nothing is stored. The routes only fill the review form; the statistical analysis is a separate call.
"""
import base64
import binascii
import logging
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field

from app.ai import client as ai
from app.ai import vision
from app.config import get_settings
from app.errors import ApiException
from app.imaging import engine
from app.limiter import ai_limit, analyze_limit, limiter

router = APIRouter(prefix="/api", tags=["image input"])
log = logging.getLogger("spinalytics.images")
_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="context")

MAX_IMAGE_BYTES = 4 * 1024 * 1024
_MAGIC = ((b"\x89PNG\r\n\x1a\n", "image/png"), (b"\xff\xd8\xff", "image/jpeg"))


class ImageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image_base64: str = Field(min_length=100, max_length=int(MAX_IMAGE_BYTES * 1.4))


class VertebraOutline(BaseModel):
    level: str
    quad: list[list[float]]  # four corners in image pixels: superior-left, superior-right, inferior-right, inferior-left as seen


class ViewResult(BaseModel):
    kind: str
    bbox: list[int]
    px_per_mm: float
    vertebrae: list[VertebraOutline]
    issues: list[str]


class MeasureResponse(BaseModel):
    width: int
    height: int
    views: list[ViewResult]
    measurements: dict[str, float]
    found: int
    issues: list[str]
    elapsed_ms: int


class ContextResponse(BaseModel):
    is_spine: bool
    kind: str
    summary: str
    person: dict[str, float]
    measurements: dict[str, float]  # values printed on the image, if any (never estimated)
    found: int
    ai_generated: bool = True


def _mime(raw: bytes) -> str | None:
    for magic, mime in _MAGIC:
        if raw.startswith(magic):
            return mime
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    return None


def _decode(body: ImageRequest) -> tuple[bytes, str]:
    try:
        raw = base64.b64decode(body.image_base64, validate=True)
    except (binascii.Error, ValueError):
        raise ApiException(422, "bad_image", "The image could not be read. Use a PNG, JPEG or WebP file.")
    mime = _mime(raw)
    if mime is None or len(raw) > MAX_IMAGE_BYTES:
        raise ApiException(422, "bad_image", "Use a PNG, JPEG or WebP image of at most 4 MB.")
    return raw, mime


@router.post("/measure-image", response_model=MeasureResponse)
@limiter.limit(analyze_limit)
def measure_image(request: Request, body: ImageRequest) -> MeasureResponse:
    raw, _ = _decode(body)
    start = time.perf_counter()
    try:
        res = engine.measure(raw)
    except engine.ImageProblem:
        raise ApiException(422, "bad_image", "The image could not be opened. Use a PNG, JPEG or WebP file.")
    views = [
        ViewResult(
            kind=v.kind,
            bbox=list(v.bbox),
            px_per_mm=round(v.px_per_mm, 4),
            vertebrae=[VertebraOutline(level=lv, quad=[[round(float(x), 1), round(float(y), 1)] for x, y in q]) for lv, q in v.quads.items()],
            issues=v.issues,
        )
        for v in res.views
    ]
    return MeasureResponse(width=res.width, height=res.height, views=views, measurements=res.measurements, found=len(res.measurements), issues=res.issues, elapsed_ms=round((time.perf_counter() - start) * 1000))


@router.post("/read-context", response_model=ContextResponse)
@limiter.limit(ai_limit)
def read_context(request: Request, body: ImageRequest) -> ContextResponse:
    raw, mime = _decode(body)
    settings = get_settings()
    if not settings.ai_assistant_configured:
        raise ApiException(503, "ai_not_configured", "Reading report text needs the optional AI service, which is not set up on this server.")

    future = _pool.submit(ai.read_image, vision.IMAGE_SYSTEM_INSTRUCTION, raw, mime, vision.INSTRUCTION, api_key=settings.gemini_api_key, model=settings.ai_model, timeout=ai.IMAGE_TIMEOUT_SECONDS)
    try:
        text = future.result(timeout=ai.IMAGE_TIMEOUT_SECONDS)
    except FutureTimeout:
        future.cancel()
        raise ApiException(504, "ai_timeout", "Reading the report took too long. You can still fill in the details by hand.")
    except ai.AiNotConfigured:
        raise ApiException(503, "ai_not_configured", "Reading report text needs the optional AI service, which is not set up on this server.")
    except ai.AiQuota:
        raise ApiException(503, "ai_quota", "The report reader is temporarily unavailable (usage limit reached). You can still fill in the details by hand.")
    except ai.AiTimeout:
        raise ApiException(504, "ai_timeout", "Reading the report took too long. You can still fill in the details by hand.")
    except ai.AiError:
        raise ApiException(502, "ai_error", "The report reader is temporarily unavailable. You can still fill in the details by hand.")

    try:
        mapped = vision.map_to_request(vision.parse_json(text))
    except ValueError:
        raise ApiException(502, "ai_error", "The report could not be understood. You can still fill in the details by hand.")
    return ContextResponse(**mapped, found=len(mapped["measurements"]))
