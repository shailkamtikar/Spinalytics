"""Reads a spine MRI or report image with Gemini and returns the printed values for the review step.

Nothing is stored. The route only fills the review form; the statistical analysis is a separate call.
"""
import base64
import binascii
import logging
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field

from app.ai import client as ai
from app.ai import vision
from app.config import get_settings
from app.errors import ApiException
from app.limiter import ai_limit, limiter

router = APIRouter(prefix="/api", tags=["assistant"])
log = logging.getLogger("spinalytics.extract")
_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="extract")

MAX_IMAGE_BYTES = 4 * 1024 * 1024
_MAGIC = ((b"\x89PNG\r\n\x1a\n", "image/png"), (b"\xff\xd8\xff", "image/jpeg"))


class ExtractRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image_base64: str = Field(min_length=100, max_length=int(MAX_IMAGE_BYTES * 1.4))


class ExtractResponse(BaseModel):
    is_spine: bool
    kind: str
    summary: str
    measurements: dict[str, float]
    person: dict[str, float]
    found: int
    ignored: int
    ai_generated: bool = True


def _mime(raw: bytes) -> str | None:
    for magic, mime in _MAGIC:
        if raw.startswith(magic):
            return mime
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    return None


@router.post("/extract-image", response_model=ExtractResponse)
@limiter.limit(ai_limit)
def extract_image(request: Request, body: ExtractRequest) -> ExtractResponse:
    try:
        raw = base64.b64decode(body.image_base64, validate=True)
    except (binascii.Error, ValueError):
        raise ApiException(422, "bad_image", "The image could not be read. Use a PNG, JPEG or WebP file.")
    mime = _mime(raw)
    if mime is None or len(raw) > MAX_IMAGE_BYTES:
        raise ApiException(422, "bad_image", "Use a PNG, JPEG or WebP image of at most 4 MB.")

    settings = get_settings()
    if not settings.ai_assistant_configured:
        raise ApiException(503, "ai_not_configured", "Reading images needs the optional AI service, which is not set up on this server.")

    future = _pool.submit(ai.read_image, vision.IMAGE_SYSTEM_INSTRUCTION, raw, mime, vision.INSTRUCTION, api_key=settings.gemini_api_key, model=settings.ai_model, timeout=ai.IMAGE_TIMEOUT_SECONDS)
    try:
        text = future.result(timeout=ai.IMAGE_TIMEOUT_SECONDS)
    except FutureTimeout:
        future.cancel()
        raise ApiException(504, "ai_timeout", "Reading the image took too long. Try a smaller or clearer image.")
    except ai.AiNotConfigured:
        raise ApiException(503, "ai_not_configured", "Reading images needs the optional AI service, which is not set up on this server.")
    except ai.AiQuota:
        raise ApiException(503, "ai_quota", "The image reader is temporarily unavailable (usage limit reached). You can still enter values by hand.")
    except ai.AiTimeout:
        raise ApiException(504, "ai_timeout", "Reading the image took too long. Try a smaller or clearer image.")
    except ai.AiError:
        raise ApiException(502, "ai_error", "The image reader is temporarily unavailable. You can still enter values by hand.")

    try:
        mapped = vision.map_to_request(vision.parse_json(text))
    except ValueError:
        raise ApiException(502, "ai_error", "The image could not be understood. Try a clearer image, or enter the values by hand.")
    return ExtractResponse(**mapped, found=len(mapped["measurements"]))
