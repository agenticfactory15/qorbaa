"""Automated tests for FastAPI verification webapp, cycle prevention, and Excel export."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from fastapi.testclient import TestClient

from arabic_tree.excel_export import export_excel
from arabic_tree.webapp import _has_cycle, app


def test_cycle_prevention():
    indis = [
        {"id": "n1", "name": "سالم", "father_id": None},
        {"id": "n2", "name": "علي", "father_id": "n1"},
        {"id": "n3", "name": "محمد", "father_id": "n2"},
    ]
    assert _has_cycle(indis, "n1", "n3") is True
    assert _has_cycle(indis, "n2", "n2") is True
    assert _has_cycle(indis, "n3", "n1") is False
    assert _has_cycle(indis, "n3", None) is False


def test_excel_export(tmp_path: Path):
    indis = [
        {"id": "n1", "name": "سالم", "full_ancestral_name": "سالم المسيطير", "father_id": None, "sex": "M", "raw_ocr_name": "سالم", "name_confidence": 0.98, "relationship_confidence": 0.99, "review_status": "approved", "uncertainty_reason": ""},
        {"id": "n2", "name": "علي", "full_ancestral_name": "علي بن سالم المسيطير", "father_id": "n1", "sex": "M", "raw_ocr_name": "علي", "name_confidence": 0.95, "relationship_confidence": 0.95, "review_status": "unreviewed", "uncertainty_reason": ""},
    ]
    out = export_excel(indis, tmp_path / "test.xlsx", family_surname="المسيطير")
    assert out.exists()
    assert out.stat().st_size > 2000


def test_webapp_root_and_sessions():
    client = TestClient(app)
    r = client.get("/")
    assert r.status_code == 200
    assert "قُربى — محوّل شجرة العائلة" in r.text

    rs = client.get("/api/sessions")
    assert rs.status_code == 200
    assert "sessions" in rs.json()
