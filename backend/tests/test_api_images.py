import base64
import json
from pathlib import Path

import pytest

from app.ai import client as ai
from app.ai import vision
from app.config import get_settings

SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 200


@pytest.fixture(autouse=True)
def _configured(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-0042")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def post(client, route, raw):
    return client.post(f"/api/{route}", json={"image_base64": base64.b64encode(raw).decode()})


def fake(payload):
    calls = []

    def _read(system, image, mime, instruction, **kw):
        calls.append({"mime": mime, "model": kw["model"]})
        if isinstance(payload, Exception):
            raise payload
        return payload if isinstance(payload, str) else json.dumps(payload)

    _read.calls = calls
    return _read


REPORT = {
    "is_spine_document": True,
    "document_kind": "report",
    "summary": "A report.",
    "person": {"age_years": 67, "sex": "Male", "height_cm": 181.7, "weight_kg": 9999, "name": "Jane Roe", "smoker": "no", "prior_spinal_injury": True, "physical_activity": "moderate", "back_pain_score_0_10": 3, "heavy_lifting_occupation": "maybe"},
    "vertebrae": {"L3": {"height_anterior_mm": "28.57", "width_mm": 46.42}, "X9": {"width_mm": 1}},
    "discs": {"L4-L5": {"height_mm": 10.99, "sagittal_deg": "-16,0"}, "Q1-Q2": {"height_mm": 3}},
    "regional": {"lumbar_deg": 59.1},
}


# ---------------------------------------------------------------- measure-image (no AI)
def test_measure_image_returns_numbers_and_outlines(client):
    r = post(client, "measure-image", (SAMPLES / "mri_case2.png").read_bytes())
    body = r.json()
    assert r.status_code == 200 and body["found"] == 204 and body["issues"] == []
    assert {v["kind"] for v in body["views"]} == {"sagittal", "coronal"}
    v = body["views"][0]
    assert len(v["vertebrae"]) == 24 and len(v["vertebrae"][0]["quad"]) == 4 and body["width"] > 1000 and body["elapsed_ms"] >= 0


def test_measure_image_needs_no_key_and_never_calls_the_model(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    get_settings.cache_clear()
    f = fake(REPORT)
    monkeypatch.setattr(ai, "read_image", f)
    assert post(client, "measure-image", (SAMPLES / "mri_case1.png").read_bytes()).status_code == 200
    assert f.calls == []


def test_measure_image_on_a_text_page_says_why(client):
    body = post(client, "measure-image", (SAMPLES / "report_case1.png").read_bytes()).json()
    assert body["found"] == 0 and body["views"] == [] and body["issues"]


@pytest.mark.parametrize("route", ["measure-image", "read-context"])
def test_bad_files_are_rejected_before_any_work(client, monkeypatch, route):
    f = fake(REPORT)
    monkeypatch.setattr(ai, "read_image", f)
    assert post(client, route, b"%PDF-1.4" + b"0" * 300).status_code == 422
    assert client.post(f"/api/{route}", json={"image_base64": "!!not base64!!" * 20}).status_code == 422
    assert post(client, route, PNG + b"0" * (4 * 1024 * 1024)).status_code == 422
    assert f.calls == []


def test_a_png_that_is_not_really_an_image_is_a_clean_422(client):
    assert post(client, "measure-image", PNG).status_code == 422


def test_large_body_allowed_only_on_the_image_routes(client):
    assert post(client, "measure-image", (SAMPLES / "mri_case1.png").read_bytes()).status_code == 200  # over 256 KB
    assert client.post("/api/analyze", content=b"x" * (300 * 1024), headers={"Content-Type": "application/json"}).status_code == 413


# ---------------------------------------------------------------- read-context (AI)
def test_report_details_are_mapped_and_checked(client, monkeypatch):
    f = fake(REPORT)
    monkeypatch.setattr(ai, "read_image", f)
    r = post(client, "read-context", PNG)
    body = r.json()
    assert r.status_code == 200 and body["is_spine"] is True and body["kind"] == "report"
    assert body["person"] == {"sex_male": 1, "age_years": 67, "height_cm": 181.7, "back_pain_score_0_10": 3, "smoker": 0, "prior_spinal_injury": 1, "physical_activity_level": 2}
    m = body["measurements"]
    assert m["L3_vertebral_body_height_anterior_mm"] == 28.57 and m["L4_L5_segmental_sagittal_angle_deg"] == -16.0 and m["lumbar_sagittal_angle_L1_S1_deg"] == 59.1
    assert body["found"] == len(m) == 5
    assert f.calls[0]["model"] == "gemini-3.5-flash-lite" and f.calls[0]["mime"] == "image/png"


def test_not_a_spine_document(client, monkeypatch):
    monkeypatch.setattr(ai, "read_image", fake({"is_spine_document": False, "document_kind": "other", "summary": "A cat."}))
    body = post(client, "read-context", PNG).json()
    assert body["is_spine"] is False and body["found"] == 0 and body["person"] == {}


def test_no_key(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    get_settings.cache_clear()
    r = post(client, "read-context", PNG)
    assert r.status_code == 503 and r.json()["error"]["code"] == "ai_not_configured"


@pytest.mark.parametrize("exc,status,code", [(ai.AiQuota("q"), 503, "ai_quota"), (ai.AiTimeout("t"), 504, "ai_timeout"), (ai.AiError("e"), 502, "ai_error")])
def test_ai_failures_are_controlled(client, monkeypatch, exc, status, code):
    monkeypatch.setattr(ai, "read_image", fake(exc))
    r = post(client, "read-context", PNG)
    assert r.status_code == status and r.json()["error"]["code"] == code


def test_unparseable_answer(client, monkeypatch):
    monkeypatch.setattr(ai, "read_image", fake("sorry, no json"))
    assert post(client, "read-context", PNG).status_code == 502


def test_parse_json_tolerates_fences():
    assert vision.parse_json('```json\n{"a": 1}\n```') == {"a": 1}
