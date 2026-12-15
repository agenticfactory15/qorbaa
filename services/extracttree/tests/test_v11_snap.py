"""Lexicon snap: misread names one shape-confusion away from a listed name are corrected and stay reviewable."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "qorbaa_v11_eval"))
from decisions import snap  # noqa: E402


def _tree(*names):
    return {"rows": [dict(id=i, name=n, kind="paint", score=.9, parent=None) for i, n in enumerate(names)]}


def test_dot_confusions_snap_to_listed_name_and_stay_reviewable():
    t = _tree("سلماز", "عبدالرخمن")
    snap(t)
    assert [p["name"] for p in t["rows"]] == ["سلمان", "عبدالرحمن"]
    assert all(p["method11"] == "lexicon-snap" and p["prior11"] for p in t["rows"])


def test_listed_unreadable_and_approved_names_are_left_alone():
    t = _tree("محمد", "قه", "سلماز")
    t["rows"][2]["approved"] = True
    snap(t)
    assert [p["name"] for p in t["rows"]] == ["محمد", "قه", "سلماز"]
