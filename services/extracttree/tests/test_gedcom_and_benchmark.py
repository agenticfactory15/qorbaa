"""Automated unit tests for GEDCOM 5.5.1 parser/writer/validator and one-to-one benchmark."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from arabic_tree.arabic_utils import normalize_arabic, strip_family_surname
from arabic_tree.benchmark import evaluate_trees
from arabic_tree.gedcom import export_gedcom, parse_gedcom_text, validate_gedcom


def test_arabic_normalization():
    assert normalize_arabic("إبراهيم") == "ابراهيم"
    assert normalize_arabic("عبد الله") == "عبدالله"
    assert normalize_arabic("الدخيّل") == "الدخيل"
    assert strip_family_surname("محمد المسيطير", "المسيطير") == "محمد"


def test_gedcom_roundtrip_and_validation():
    indis = [
        {"id": "n1", "name": "سالم", "father_id": None, "sex": "M"},
        {"id": "n2", "name": "محمد", "father_id": "n1", "sex": "M"},
        {"id": "n3", "name": "إبراهيم", "father_id": "n1", "sex": "M"},
        {"id": "n4", "name": "محمد", "father_id": "n2", "sex": "M"},
    ]
    ged = export_gedcom(indis, family_surname="المسيطير")
    val = validate_gedcom(ged)
    assert val["valid"] is True
    assert val["individual_count"] == 4
    assert val["family_count"] == 2

    tree = parse_gedcom_text(ged)
    assert len(tree.persons) == 4
    assert len(tree.edges) == 3


def test_benchmark_distinguishes_duplicate_arabic_names():
    # Two different "محمد"s with different fathers: swapping them should lower relationship F1
    ref_ged = export_gedcom([
        {"id": "r1", "name": "سالم", "father_id": None},
        {"id": "r2", "name": "علي", "father_id": "r1"},
        {"id": "r3", "name": "صالح", "father_id": "r1"},
        {"id": "r4", "name": "محمد", "father_id": "r2"},
        {"id": "r5", "name": "محمد", "father_id": "r3"},
    ])
    pred_wrong_ged = export_gedcom([
        {"id": "p1", "name": "سالم", "father_id": None},
        {"id": "p2", "name": "علي", "father_id": "p1"},
        {"id": "p3", "name": "صالح", "father_id": "p1"},
        {"id": "p4", "name": "محمد", "father_id": "p2"},
        {"id": "p5", "name": "محمد", "father_id": "p2"},  # wrong father!
    ])
    res = evaluate_trees(parse_gedcom_text(pred_wrong_ged), parse_gedcom_text(ref_ged), pred_wrong_ged)
    assert res["counts"]["matched_individuals"] == 5
    assert res["counts"]["matched_edges"] == 3
    assert res["metrics"]["relationship_f1"] == 75.0
    assert res["metrics"]["gedcom_valid"] is True
