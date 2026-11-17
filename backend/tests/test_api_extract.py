import base64
import json

import pytest

from app.ai import client as ai
from app.ai import vision
from app.config import get_settings

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 200


@pytest.fixture(autouse=True)
def _configured(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-0042")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def post(client, raw=PNG):
    return client.post("/api/extract-image", json={"image_base64": base64.b64encode(raw).decode()})


def fake(payload):
    calls = []

    def _read(system, image, mime, instruction, **kw):
        calls.append({"mime": mime, "model": kw["model"]})
        if isinstance(payload, Exception):
            raise payload
        return payload if isinstance(payload, str) else json.dumps(payload)

    _read.calls = calls
    return _read


GOOD = {
    "is_spine_document": True,
    "document_kind": "report",
    "summary": "A report.",
    "person": {"age_years": 67, "sex": "Male", "height_cm": 181.7, "weight_kg": 9999, "name": "Jane Roe"},
    "vertebrae": {"L3": {"height_anterior_mm": "28.57", "width_mm": 46.42}, "X9": {"width_mm": 1}},
    "discs": {"L4-L5": {"height_mm": 10.99, "sagittal_deg": "-16,0"}, "Q1-Q2": {"height_mm": 3}},
    "regional": {"lumbar_deg": 59.1},
}


def test_values_are_mapped_to_catalog_columns(client, monkeypatch):
    f = fake(GOOD)
    monkeypatch.setattr(ai, "read_image", f)
    r = post(client)
    body = r.json()
    assert r.status_code == 200 and body["is_spine"] is True and body["kind"] == "report"
    m = body["measurements"]
    assert m["L3_vertebral_body_height_anterior_mm"] == 28.57 and m["L4_L5_disc_height_mm"] == 10.99
    assert m["L4_L5_segmental_sagittal_angle_deg"] == -16.0 and m["lumbar_sagittal_angle_L1_S1_deg"] == 59.1
    assert body["found"] == len(m) == 5 and body["ignored"] == 2
    assert f.calls[0]["model"] == "gemini-3.5-flash-lite" and f.calls[0]["mime"] == "image/png"


def test_person_is_checked_and_unknown_keys_dropped(client, monkeypatch):
    monkeypatch.setattr(ai, "read_image", fake(GOOD))
    p = post(client).json()["person"]
    assert p == {"sex_male": 1, "age_years": 67, "height_cm": 181.7}  # weight out of range, name never accepted


def test_not_a_spine_image(client, monkeypatch):
    monkeypatch.setattr(ai, "read_image", fake({"is_spine_document": False, "document_kind": "other", "summary": "A cat."}))
    body = post(client).json()
    assert body["is_spine"] is False and body["found"] == 0


def test_bad_files_never_reach_the_model(client, monkeypatch):
    f = fake(GOOD)
    monkeypatch.setattr(ai, "read_image", f)
    assert post(client, b"%PDF-1.4" + b"0" * 300).status_code == 422
    assert client.post("/api/extract-image", json={"image_base64": "!!not base64!!" * 20}).status_code == 422
    assert post(client, PNG + b"0" * (4 * 1024 * 1024)).status_code == 422
    assert f.calls == []


def test_no_key(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    get_settings.cache_clear()
    r = post(client)
    assert r.status_code == 503 and r.json()["error"]["code"] == "ai_not_configured"


@pytest.mark.parametrize("exc,status,code", [(ai.AiQuota("q"), 503, "ai_quota"), (ai.AiTimeout("t"), 504, "ai_timeout"), (ai.AiError("e"), 502, "ai_error")])
def test_failures_are_controlled(client, monkeypatch, exc, status, code):
    monkeypatch.setattr(ai, "read_image", fake(exc))
    r = post(client)
    assert r.status_code == status and r.json()["error"]["code"] == code


def test_unparseable_answer(client, monkeypatch):
    monkeypatch.setattr(ai, "read_image", fake("sorry, no json"))
    assert post(client).status_code == 502


def test_large_body_allowed_only_on_this_route(client, monkeypatch):
    monkeypatch.setattr(ai, "read_image", fake(GOOD))
    assert post(client, PNG + b"0" * (3 * 1024 * 1024)).status_code == 200
    assert client.post("/api/analyze", content=b"x" * (300 * 1024), headers={"Content-Type": "application/json"}).status_code == 413


def test_parse_json_tolerates_fences():
    assert vision.parse_json('```json\n{"a": 1}\n```') == {"a": 1}
