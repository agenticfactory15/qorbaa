"""Automated tests for anchor-guided root/ancestors/branches matching and web API."""
from __future__ import annotations

import copy
import sys
from pathlib import Path

from fastapi.testclient import TestClient

PROJ = Path(__file__).resolve().parents[1]
V11_DIR = PROJ / "qorbaa_v11_eval"
if str(V11_DIR) not in sys.path:
    sys.path.insert(0, str(V11_DIR))

from anchor_guide import apply_user_anchors, parse_name_list
from src.arabic_tree.webapp import app


def _make_synthetic_tree() -> dict:
    return {
        "width": 1000,
        "height": 1500,
        "root": 0,
        "rows": [
            # Highest ancestor (garbled OCR on trunk)
            {"id": 0, "name": "مساعد", "kind": "trunk", "parent": None, "bbox": [450, 1200, 550, 1260], "score": 0.90},
            # Father of root (garbled calligraphy)
            {"id": 1, "name": "َْاء", "kind": "script", "parent": 0, "bbox": [450, 1080, 550, 1140], "score": 0.41},
            # Target root
            {"id": 2, "name": "سالم", "kind": "limb", "parent": 1, "bbox": [450, 950, 550, 1010], "score": 0.93},
            # Direct child 1 (exact)
            {"id": 3, "name": "محمد", "kind": "limb", "parent": 2, "bbox": [300, 800, 380, 850], "score": 0.96},
            # Direct child 2 (garbled kashida + bypassed root سالم to root's father id=1, like علي on m.pdf)
            {"id": 4, "name": "ملى", "kind": "limb", "parent": 1, "bbox": [600, 810, 690, 860], "score": 0.55},
            # Grandchildren under child 2 (major branch with >=3 descendants)
            {"id": 5, "name": "خالد", "kind": "leaf", "parent": 4, "bbox": [610, 680, 680, 720], "score": 0.94},
            # Extra unexpected child under root
            {"id": 6, "name": "فهد", "kind": "leaf", "parent": 2, "bbox": [480, 790, 540, 830], "score": 0.88},
            # Disconnected node (parent=None and not root)
            {"id": 7, "name": "ناصر", "kind": "leaf", "parent": None, "bbox": [820, 400, 890, 440], "score": 0.72},
            {"id": 8, "name": "سعد", "kind": "leaf", "parent": 4, "bbox": [650, 650, 710, 690], "score": 0.93},
            {"id": 9, "name": "بدر", "kind": "leaf", "parent": 4, "bbox": [580, 650, 640, 690], "score": 0.92},
        ],
    }


def test_parse_name_list_supports_arabic_and_newlines():
    assert parse_name_list("علي، عبدالله، إبراهيم\nصالح, محمد") == [
        "علي", "عبدالله", "إبراهيم", "صالح", "محمد"
    ]
    assert parse_name_list("") == []


def test_apply_user_anchors_matches_repairs_and_reports_unmatched():
    tree = _make_synthetic_tree()
    report = apply_user_anchors(
        tree,
        root_name="سالم",
        root_ancestors=["صالح", "مساعد", "أحمد"],  # أحمد is intentionally missing in image
        root_children=["محمد", "علي", "إبراهيم"],  # إبراهيم is intentionally missing in image
    )
    anchored = tree

    by_id = {r["id"]: r for r in anchored["rows"]}
    # Root matched
    assert report["matched"]["root"] is not None
    assert report["matched"]["root"]["id"] == 2

    # Ancestors: صالح (garbled َْاء) repaired, مساعد matched, أحمد unmatched
    matched_anc_names = [a["expected"] for a in report["matched"]["ancestors"]]
    assert matched_anc_names == ["صالح", "مساعد"]
    assert by_id[1]["name"] == "صالح"
    assert [a["expected"] for a in report["unmatched"]["ancestors"]] == ["أحمد"]

    # Children: محمد matched, علي matched & repaired from ملى + re-anchored to سالم (id=2), إبراهيم unmatched
    matched_kid_names = [c["expected"] for c in report["matched"]["children"]]
    assert set(matched_kid_names) == {"محمد", "علي"}
    assert by_id[4]["name"] == "علي"
    assert by_id[4]["parent"] == 2
    assert [c["expected"] for c in report["unmatched"]["expected_children"]] == ["إبراهيم"]

    # Extra root child surfaced (فهد id=6)
    extra_ids = [e["id"] for e in report["unmatched"]["extra_root_children"]]
    assert extra_ids == [6]

    # Disconnected node surfaced (ناصر id=7)
    disc_ids = [d["id"] for d in report["unmatched"]["disconnected_nodes"]]
    assert disc_ids == [7]

    # Repairs recorded
    assert len(report["repairs"]) >= 2


def test_webapp_sessions_and_reanchor_endpoint():
    client = TestClient(app)

    r_hz = client.get("/healthz")
    assert r_hz.status_code == 200
    assert r_hz.json()["status"] == "ok"

    r_home = client.get("/")
    assert r_home.status_code == 200
    assert "تحديد الجذر والفروع" in r_home.text
    assert "المطابقة وما لم يُطابق" in r_home.text
    assert "setFinalViewMode" in r_home.text

    r_list = client.get("/api/sessions")
    assert r_list.status_code == 200
    assert "sessions" in r_list.json()
