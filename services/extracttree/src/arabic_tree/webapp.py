"""Lightweight local FastAPI web application powered by improved Qorbaa-V11 + Anchor-Guided Root/Ancestors/Branches matching."""
from __future__ import annotations

import json
import os
import shutil
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import cv2
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .benchmark import evaluate_trees
from .engine import compute_full_ancestral_names
from .excel_export import export_excel
from .gedcom import export_gedcom, parse_gedcom_text, validate_gedcom

PROJECT_ROOT = Path(__file__).resolve().parents[2]
V11_DIR = PROJECT_ROOT / "qorbaa_v11_eval"
if str(V11_DIR) not in sys.path:
    sys.path.insert(0, str(V11_DIR))

OUTPUTS_ROOT = PROJECT_ROOT / "outputs"
STATIC_DIR = Path(__file__).resolve().parent / "static"

app = FastAPI(title="Arabic Family Tree Extractor & Verifier (V11 + Anchor Guide)", version="0.3.0")
OUTPUTS_ROOT.mkdir(parents=True, exist_ok=True)
# Uploaded trees hold real family names. Keep them only as long as a review needs, then delete them.
RETENTION_SECONDS = float(os.environ.get("EXTRACTTREE_RETENTION_DAYS", "7")) * 86400


def _prune_old_sessions() -> None:
    cutoff = time.time() - RETENTION_SECONDS
    for d in OUTPUTS_ROOT.iterdir():
        try:
            if d.is_dir() and d.stat().st_mtime < cutoff:
                shutil.rmtree(d, ignore_errors=True)
        except OSError:
            continue


def _refuse_when_busy() -> None:
    # One extraction at a time: the service shares a CPU with Qorbaa.
    if any(j.get("status") == "running" for j in _JOBS.values()):
        raise HTTPException(429, "المحوّل مشغول بشجرة أخرى الآن. حاول بعد دقائق.")
STATIC_DIR.mkdir(parents=True, exist_ok=True)

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


_IMG_CACHE: dict[str, Any] = {}


def _load_full_image(d: Path):
    key = str(d)
    if key in _IMG_CACHE:
        return _IMG_CACHE[key]
    for fname in ("artwork_full.jpg", "artwork_full.png"):
        p = d / fname
        if p.exists():
            img = cv2.imread(str(p))
            if img is not None:
                if len(_IMG_CACHE) >= 2:
                    _IMG_CACHE.pop(next(iter(_IMG_CACHE)))
                _IMG_CACHE[key] = img
                return img
    raise HTTPException(404, "Artwork image missing")


def _session_dir(session_id: str) -> Path:
    if not session_id or "/" in session_id or "\\" in session_id or ".." in session_id:
        raise HTTPException(400, "Invalid session_id")
    d = OUTPUTS_ROOT / session_id
    if not d.exists():
        raise HTTPException(404, f"Session '{session_id}' not found")
    return d


def _load_session_state(d: Path) -> dict[str, Any]:
    rev = d / "reviewed.json"
    raw = d / "result.json"
    if rev.exists():
        return json.loads(rev.read_text(encoding="utf-8"))
    if raw.exists():
        return json.loads(raw.read_text(encoding="utf-8"))
    raise HTTPException(404, "Session result.json missing")


def _has_cycle(individuals: list[dict], child_id: str, new_father_id: str | None) -> bool:
    if not new_father_id:
        return False
    if new_father_id == child_id:
        return True
    parent_map = {ind["id"]: ind.get("father_id") for ind in individuals}
    parent_map[child_id] = new_father_id
    cur = new_father_id
    seen = {child_id}
    while cur:
        if cur in seen:
            return True
        seen.add(cur)
        cur = parent_map.get(cur)
    return False


def v11_tree_to_ui_state(
    v11_tree: dict[str, Any],
    source_file: str,
    family_surname: str = "",
    processing_seconds: float = 0.0,
) -> dict[str, Any]:
    """Convert a V11 tree dict (with anchorReport) into the unified UI session state."""
    anchor_rep = v11_tree.get("anchorReport") or {}
    doubt_by_id = {d["id"]: d for d in (anchor_rep.get("doubts") or [])}
    disc_by_id = {d["id"]: d for d in ((anchor_rep.get("unmatched") or {}).get("disconnected_nodes") or [])}

    rows = v11_tree["rows"]
    individuals: list[dict[str, Any]] = []
    for r in rows:
        if r.get("excluded"):
            continue
        a, b, c, d = r["bbox"]
        cx, cy = (a + c) / 2.0, (b + d) / 2.0
        nid = f"r{r['id']}"
        fid = f"r{r['parent']}" if r.get("parent") is not None else None
        issues = list(r.get("issues11") or [])
        if r.get("stop"):
            issues.append(f"stop:{r['stop']}")
        alts = []
        for alt in (r.get("alternatives") or []) + (r.get("suggestions") or []):
            if isinstance(alt, str) and alt.strip() and alt != r.get("name"):
                alts.append({"text": alt, "score": round(float(r.get("score", 0.5)), 3), "source": "v11"})
        # Deduplicate alternatives
        seen_a = set()
        uniq_alts = []
        for x in alts:
            if x["text"] not in seen_a:
                seen_a.add(x["text"])
                uniq_alts.append(x)

        name = (r.get("name") or "").strip()
        dinfo = doubt_by_id.get(r["id"]) or {}
        disc_info = disc_by_id.get(r["id"]) or {}
        doubt_spots = list(dinfo.get("doubt_spots") or [])
        sugg_parents = list(disc_info.get("suggested_parents") or dinfo.get("suggested_parents") or [])

        individuals.append({
            "id": nid,
            "v11_id": r["id"],
            "kind": r.get("kind", "leaf"),
            "name": name or "غير مقروء",
            "raw_ocr_name": r.get("priorAnchor") or r.get("prior11") or r.get("rawOCR") or name,
            "name_confidence": round(float(r.get("score", 0.0)), 4),
            "alternatives": uniq_alts[:5],
            "cx": round(cx, 1),
            "cy": round(cy, 1),
            "bbox": [int(a), int(b), max(1, int(c - a)), max(1, int(d - b))],
            "father_id": fid,
            "relationship_confidence": 0.45 if (r.get("branch11") in ("gap", "crossing", "ambiguous") or r.get("directionConflict") or r["id"] in disc_by_id) else 0.95,
            "relationship_uncertain": bool(r.get("branch11") in ("gap", "crossing", "ambiguous") or r.get("directionConflict") or (fid is None and r["id"] != v11_tree.get("root"))),
            "alternative_parents": sugg_parents,
            "sex": "M",
            "review_status": "approved" if r.get("approved") else "unreviewed",
            "needs_review": bool(doubt_spots and not r.get("approved")),
            "uncertainty_reason": " • ".join(doubt_spots) if doubt_spots else " • ".join(issues),
            "doubt_spots": doubt_spots,
            "doubt_type": dinfo.get("doubt_type", ""),
            "is_unlinked_head": r["id"] in disc_by_id,
            "anchor_role": r.get("anchorRole", ""),
            "anchor_matched": bool(r.get("anchorMatched")),
        })

    compute_full_ancestral_names(individuals, family_surname=family_surname)
    ged_text = export_gedcom(individuals, family_surname=family_surname)
    ged_val = validate_gedcom(ged_text)

    return {
        "metadata": {
            "source_file": source_file,
            "width": int(v11_tree.get("width", 1000)),
            "height": int(v11_tree.get("height", 1000)),
            "processing_seconds": round(processing_seconds, 2),
            "engine_version": "Qorbaa-V11-Improved + AnchorGuide",
            "ocr_model": "arabic_PP-OCRv5_mobile_rec.onnx (OpenCV DNN CPU, Apache-2.0)",
            "family_surname": family_surname,
            "gedcom_valid": ged_val["valid"],
        },
        "summary": {
            "total_individuals": len(individuals),
            "total_relationships": sum(1 for n in individuals if n.get("father_id")),
            "needs_review_count": sum(1 for n in individuals if n.get("needs_review")),
            "uncertain_relationships_count": sum(1 for n in individuals if n.get("relationship_uncertain")),
            "roots": [n["id"] for n in individuals if not n.get("father_id")],
        },
        "anchor_report": anchor_rep,
        "individuals": individuals,
        "draft_gedcom": ged_text,
    }


@app.get("/healthz")
def healthz():
    return {"status": "ok", "service": "extracttree"}


@app.get("/", response_class=HTMLResponse)
def index():
    html_file = STATIC_DIR / "index.html"
    if not html_file.exists():
        return HTMLResponse("<h1>UI index.html not found</h1>")
    return HTMLResponse(html_file.read_text(encoding="utf-8"))


@app.get("/api/sessions")
def list_sessions(ids: str = ""):
    # Only the sessions this browser started (their ids are unguessable); never everyone's uploads.
    sessions = []
    for name in [s for s in ids.split(",") if s][:50]:
        if "/" in name or "\\" in name or ".." in name:
            continue
        d = OUTPUTS_ROOT / name
        if d.is_dir() and (d / "result.json").exists():
            try:
                data = _load_session_state(d)
                sessions.append({
                    "id": d.name,
                    "source_file": data.get("metadata", {}).get("source_file", ""),
                    "total_individuals": len(data.get("individuals", [])),
                    "needs_review": sum(1 for i in data.get("individuals", []) if i.get("needs_review")),
                    "has_saved_edits": (d / "reviewed.json").exists(),
                    "has_anchors": bool(data.get("anchor_report")),
                })
            except Exception:
                continue
    return {"sessions": sessions}


_JOBS: dict[str, dict[str, Any]] = {}


def _run_extraction_job(
    job_id: str,
    sid: str,
    out_dir: Path,
    in_path: Path,
    family_surname: str,
    root_name: str,
    root_ancestors: str,
    root_children: str,
) -> None:
    import fresh as v11_fresh
    from anchor_guide import apply_user_anchors
    from fresh import extract as v11_extract
    from fresh import render as v11_render
    from hybrid import improve as v11_improve

    t0 = time.time()
    # Real-time batch-level progress tracking across OCR passes
    phase_state = {"base": 10.0, "span": 48.0, "sub_idx": 0, "sub_total": 3}

    def _set_pct(new_pct: float, stage: str | None = None):
        cur = _JOBS[job_id]
        pct_val = round(min(99.0, max(cur.get("pct", 0.0), new_pct)), 1)
        elapsed = max(0.1, time.time() - t0)
        eta = None
        if pct_val >= 8.0 and elapsed >= 1.5:
            raw_eta = elapsed * (100.0 - pct_val) / pct_val
            prev_eta = cur.get("eta_seconds")
            eta = round(0.45 * raw_eta + 0.55 * prev_eta, 1) if prev_eta is not None else round(raw_eta, 1)
            eta = max(1.0, eta)
        upd: dict[str, Any] = {"pct": pct_val, "elapsed_seconds": round(elapsed, 1), "eta_seconds": eta}
        if stage is not None:
            upd["stage"] = stage
        cur.update(upd)

    def _ocr_progress(done: int, total: int):
        if total <= 0:
            return
        frac = done / total
        sub_span = phase_state["span"] / max(1, phase_state["sub_total"])
        p = phase_state["base"] + (phase_state["sub_idx"] + frac) * sub_span
        _set_pct(p)
        if done >= total:
            phase_state["sub_idx"] = min(phase_state["sub_total"] - 1, phase_state["sub_idx"] + 1)

    try:
        _set_pct(5.0, "1/4 — تصيير الصورة عالية الدقة...")
        im = v11_render(str(in_path), 0)
        cv2.imwrite(str(out_dir / "artwork_full.jpg"), im, [cv2.IMWRITE_JPEG_QUALITY, 92])
        _IMG_CACHE[str(out_dir)] = im

        v11_fresh._PROGRESS_CB = _ocr_progress
        phase_state.update(base=12.0, span=46.0, sub_idx=0, sub_total=3)
        _set_pct(12.0, "2/4 — اكتشاف الأوراق والأغصان وقراءة الأسماء...")
        raw_tree = v11_extract(im, "auto", "auto")

        phase_state.update(base=58.0, span=34.0, sub_idx=0, sub_total=2)
        _set_pct(58.0, "3/4 — تحسين القراءات المشكوك فيها وتتبع المسارات...")
        v11_tree = v11_improve(im, raw_tree, str(in_path), 0, "auto")
        v11_fresh._PROGRESS_CB = None
        (out_dir / "v11_tree_raw.json").write_text(json.dumps(v11_tree, ensure_ascii=False, indent=1), encoding="utf-8")

        _set_pct(93.0, "4/4 — تثبيت الجذر والفروع وبناء الشجرة الكاملة وملف GEDCOM...")
        anchor_rep = apply_user_anchors(
            v11_tree,
            root_name=root_name,
            root_ancestors=root_ancestors,
            root_children=root_children,
        )
        (out_dir / "v11_tree.json").write_text(json.dumps(v11_tree, ensure_ascii=False, indent=1), encoding="utf-8")
        dt = time.time() - t0

        state = v11_tree_to_ui_state(
            v11_tree,
            source_file=str(in_path),
            family_surname=family_surname.strip(),
            processing_seconds=dt,
        )
        (out_dir / "result.json").write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        (out_dir / "draft.ged").write_text(state["draft_gedcom"], encoding="utf-8")
        export_excel(state["individuals"], out_dir / "draft.xlsx", family_surname=family_surname.strip())

        _JOBS[job_id].update(
            status="done",
            stage="اكتمل بناء الشجرة الكاملة وملف GEDCOM!",
            pct=100,
            eta_seconds=0,
            session_id=sid,
            summary=state["summary"],
            metadata=state["metadata"],
            anchor_report=anchor_rep,
            elapsed_seconds=round(dt, 1),
        )
    except Exception as exc:
        v11_fresh._PROGRESS_CB = None
        _JOBS[job_id].update(status="error", stage=f"حدث خطأ: {exc}", error=str(exc))


@app.post("/api/extract/start")
async def api_extract_start(
    file: UploadFile = File(...),
    family_surname: str = Form(""),
    root_name: str = Form(""),
    root_ancestors: str = Form(""),
    root_children: str = Form(""),
):
    _refuse_when_busy()
    _prune_old_sessions()
    sid = f"v11_{uuid.uuid4().hex}"
    job_id = uuid.uuid4().hex[:10]
    out_dir = OUTPUTS_ROOT / sid
    out_dir.mkdir(parents=True, exist_ok=True)
    suffix = Path(file.filename or "upload.png").suffix or ".png"
    in_path = out_dir / f"input{suffix}"
    with in_path.open("wb") as f:
        shutil.copyfileobj(file.file, f)

    _JOBS[job_id] = {
        "job_id": job_id,
        "session_id": sid,
        "status": "running",
        "stage": "بدء المعالجة...",
        "pct": 5,
        "started_at": time.time(),
    }
    th = threading.Thread(
        target=_run_extraction_job,
        args=(job_id, sid, out_dir, in_path, family_surname, root_name, root_ancestors, root_children),
        daemon=True,
    )
    th.start()
    return {"job_id": job_id, "session_id": sid}


@app.get("/api/extract/status/{job_id}")
def api_extract_status(job_id: str):
    job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    out = dict(job)
    if out.get("status") == "running":
        out["elapsed_seconds"] = round(time.time() - out["started_at"], 1)
    return out


@app.post("/api/extract")
async def api_extract(
    file: UploadFile = File(...),
    family_surname: str = Form(""),
    root_name: str = Form(""),
    root_ancestors: str = Form(""),
    root_children: str = Form(""),
):
    """Extract family tree using improved Qorbaa-V11 and anchor it to user-provided root, optional ancestors, and direct children."""
    from anchor_guide import apply_user_anchors
    from fresh import extract as v11_extract
    from fresh import render as v11_render
    from hybrid import improve as v11_improve

    t0 = time.time()
    _refuse_when_busy()
    _prune_old_sessions()
    sid = f"v11_{uuid.uuid4().hex}"
    out_dir = OUTPUTS_ROOT / sid
    out_dir.mkdir(parents=True, exist_ok=True)
    suffix = Path(file.filename or "upload.png").suffix or ".png"
    in_path = out_dir / f"input{suffix}"
    with in_path.open("wb") as f:
        shutil.copyfileobj(file.file, f)

    im = v11_render(str(in_path), 0)
    cv2.imwrite(str(out_dir / "artwork_full.jpg"), im, [cv2.IMWRITE_JPEG_QUALITY, 92])
    _IMG_CACHE[str(out_dir)] = im
    raw_tree = v11_extract(im, "auto", "auto")
    v11_tree = v11_improve(im, raw_tree, str(in_path), 0, "auto")
    (out_dir / "v11_tree_raw.json").write_text(json.dumps(v11_tree, ensure_ascii=False, indent=1), encoding="utf-8")

    anchor_rep = apply_user_anchors(
        v11_tree,
        root_name=root_name,
        root_ancestors=root_ancestors,
        root_children=root_children,
    )
    (out_dir / "v11_tree.json").write_text(json.dumps(v11_tree, ensure_ascii=False, indent=1), encoding="utf-8")
    dt = time.time() - t0

    state = v11_tree_to_ui_state(
        v11_tree,
        source_file=str(in_path),
        family_surname=family_surname.strip(),
        processing_seconds=dt,
    )
    (out_dir / "result.json").write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "draft.ged").write_text(state["draft_gedcom"], encoding="utf-8")
    export_excel(state["individuals"], out_dir / "draft.xlsx", family_surname=family_surname.strip())

    return {
        "session_id": sid,
        "summary": state["summary"],
        "metadata": state["metadata"],
        "anchor_report": anchor_rep,
    }


class AnchorPayload(BaseModel):
    root_name: str = ""
    root_ancestors: str = ""
    root_children: str = ""
    family_surname: str = ""


@app.post("/api/sessions/{session_id}/anchors")
def api_apply_anchors_to_session(session_id: str, payload: AnchorPayload):
    """Re-run anchor matching on an existing V11 session without re-running OCR!"""
    from anchor_guide import apply_user_anchors

    d = _session_dir(session_id)
    v11_raw_path = d / "v11_tree_raw.json"
    if not v11_raw_path.exists():
        raise HTTPException(400, "هذه الجلسة لا تحتوي على شجرة V11 خام لإعادة المطابقة؛ يرجى رفع الملف من جديد.")

    v11_tree = json.loads(v11_raw_path.read_text(encoding="utf-8"))
    anchor_rep = apply_user_anchors(
        v11_tree,
        root_name=payload.root_name,
        root_ancestors=payload.root_ancestors,
        root_children=payload.root_children,
    )
    (d / "v11_tree.json").write_text(json.dumps(v11_tree, ensure_ascii=False, indent=1), encoding="utf-8")

    prev = _load_session_state(d)
    surname = payload.family_surname.strip() or prev.get("metadata", {}).get("family_surname", "")
    state = v11_tree_to_ui_state(
        v11_tree,
        source_file=prev.get("metadata", {}).get("source_file", ""),
        family_surname=surname,
        processing_seconds=prev.get("metadata", {}).get("processing_seconds", 0.0),
    )
    (d / "reviewed.json").write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    (d / "reviewed.ged").write_text(state["draft_gedcom"], encoding="utf-8")
    return {"ok": True, "anchor_report": anchor_rep, "summary": state["summary"]}


@app.get("/api/sessions/{session_id}")
def get_session(session_id: str):
    d = _session_dir(session_id)
    state = _load_session_state(d)
    indis = state.get("individuals", [])
    children_map: dict[str, list[str]] = {}
    for ind in indis:
        fid = ind.get("father_id")
        if fid:
            children_map.setdefault(fid, []).append(ind["id"])
    memo: dict[str, int] = {}

    def desc_count(nid: str, seen: set[str]) -> int:
        if nid in memo:
            return memo[nid]
        if nid in seen:
            return 0
        seen.add(nid)
        c = sum(1 + desc_count(ch, seen) for ch in children_map.get(nid, []))
        memo[nid] = c
        return c

    for ind in indis:
        ind["descendant_count"] = desc_count(ind["id"], set())
    return state


class SaveStatePayload(BaseModel):
    individuals: list[dict[str, Any]]
    family_surname: str = ""


@app.post("/api/sessions/{session_id}/save")
def save_session(session_id: str, payload: SaveStatePayload):
    d = _session_dir(session_id)
    state = _load_session_state(d)
    indis = payload.individuals

    for ind in indis:
        if _has_cycle(indis, ind["id"], ind.get("father_id")):
            raise HTTPException(400, f"Circular ancestry detected on {ind['id']} ({ind.get('name')})")

    surname = payload.family_surname or state.get("metadata", {}).get("family_surname", "")
    compute_full_ancestral_names(indis, family_surname=surname)
    ged_text = export_gedcom(indis, family_surname=surname)
    ged_val = validate_gedcom(ged_text)

    state["individuals"] = indis
    state["metadata"]["family_surname"] = surname
    state["metadata"]["gedcom_valid"] = ged_val["valid"]
    state["draft_gedcom"] = ged_text

    # Recompute live reachability & remaining unlinked/doubts after user edits
    by_id = {n["id"]: n for n in indis}
    ch_map: dict[str, list[str]] = {}
    for n in indis:
        if n.get("father_id") and n["father_id"] in by_id:
            ch_map.setdefault(n["father_id"], []).append(n["id"])
    roots = [n["id"] for n in indis if not n.get("father_id")]
    # Pick primary root (largest subtree)
    def _sub_sz(nid: str, seen: set[str]) -> int:
        if nid in seen:
            return 0
        seen.add(nid)
        return 1 + sum(_sub_sz(c, seen) for c in ch_map.get(nid, []))
    primary_root = max(roots, key=lambda rid: _sub_sz(rid, set())) if roots else None
    depth_map: dict[str, int] = {}
    if primary_root:
        st = [(primary_root, 0)]
        while st:
            cur, dp = st.pop()
            if cur in depth_map:
                continue
            depth_map[cur] = dp
            for c in ch_map.get(cur, []):
                st.append((c, dp + 1))

    unlinked_heads = [n for n in indis if not n.get("father_id") and n["id"] != primary_root]
    unlinked_total = sum(1 for n in indis if n["id"] not in depth_map)
    for n in indis:
        n["is_unlinked_head"] = (not n.get("father_id") and n["id"] != primary_root)

    if state.get("anchor_report"):
        rep = state["anchor_report"]
        rep["completion"] = {
            **(rep.get("completion") or {}),
            "total_active": len(indis),
            "connected_to_root": len(depth_map),
            "unlinked_total_people": unlinked_total,
            "unlinked_subtree_count": len(unlinked_heads),
            "max_depth": max(depth_map.values()) if depth_map else 0,
            "leaf_count": sum(1 for nid in depth_map if not ch_map.get(nid)),
            "completion_pct": round(100.0 * len(depth_map) / max(1, len(indis)), 1),
            "doubt_total": sum(1 for n in indis if (n.get("doubt_spots") or n.get("is_unlinked_head")) and n.get("review_status") != "approved"),
        }
        # Refresh disconnected_nodes list in anchor_report so fixed branches disappear immediately
        old_disc = {d.get("ui_id") or f"r{d.get('id')}": d for d in ((rep.get("unmatched") or {}).get("disconnected_nodes") or [])}
        new_disc = []
        for n in unlinked_heads:
            prev_d = old_disc.get(n["id"]) or {}
            new_disc.append({
                "id": n.get("v11_id"),
                "ui_id": n["id"],
                "name": n.get("name", "غير مقروء"),
                "kind": n.get("kind", ""),
                "score": n.get("name_confidence", 0.0),
                "affected": _sub_sz(n["id"], set()),
                "bbox": prev_d.get("bbox"),
                "reason": prev_d.get("reason") or "لم يُربط هذا الاسم بالجذر أو فروعه بعد",
                "suggested_parents": n.get("alternative_parents") or prev_d.get("suggested_parents") or [],
            })
        new_disc.sort(key=lambda x: -x["affected"])
        rep.setdefault("unmatched", {})["disconnected_nodes"] = new_disc

    state["summary"] = {
        "total_individuals": len(indis),
        "total_relationships": sum(1 for n in indis if n.get("father_id")),
        "needs_review_count": sum(1 for n in indis if n.get("needs_review") and n.get("review_status") != "approved"),
        "uncertain_relationships_count": sum(1 for n in indis if n.get("relationship_uncertain") and n.get("review_status") != "approved"),
        "roots": roots,
    }
    (d / "reviewed.json").write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    (d / "reviewed.ged").write_text(ged_text, encoding="utf-8")
    return {"ok": True, "summary": state["summary"], "gedcom_valid": ged_val["valid"]}


@app.get("/api/sessions/{session_id}/image")
def get_artwork_image(session_id: str, max_dim: int = 2400):
    d = _session_dir(session_id)
    preview = d / f"artwork_preview_{max_dim}.jpg"
    if preview.exists():
        return FileResponse(preview, media_type="image/jpeg")
    img = _load_full_image(d)
    h, w = img.shape[:2]
    if max(h, w) > max_dim:
        s = max_dim / max(h, w)
        img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    cv2.imwrite(str(preview), img, [cv2.IMWRITE_JPEG_QUALITY, 90])
    return FileResponse(preview, media_type="image/jpeg")


@app.get("/api/sessions/{session_id}/crop/{node_id}")
def get_node_crop(session_id: str, node_id: str, pad: int = 12, include_father: bool = False):
    d = _session_dir(session_id)
    state = _load_session_state(d)
    by_id = {n["id"]: n for n in state.get("individuals", [])}
    node = by_id.get(node_id)
    if not node:
        raise HTTPException(404, "Node not found")

    img = _load_full_image(d)
    H, W = img.shape[:2]
    x, y, bw, bh = node.get("bbox", [int(node["cx"]) - 30, int(node["cy"]) - 20, 60, 40])
    x0, y0, x1, y1 = x - pad, y - pad, x + bw + pad, y + bh + pad

    if include_father and node.get("father_id") and node["father_id"] in by_id:
        f = by_id[node["father_id"]]
        fx, fy, fbw, fbh = f.get("bbox", [int(f["cx"]) - 30, int(f["cy"]) - 20, 60, 40])
        x0 = min(x0, fx - pad)
        y0 = min(y0, fy - pad)
        x1 = max(x1, fx + fbw + pad)
        y1 = max(y1, fy + fbh + pad)

    x0, y0 = max(0, int(x0)), max(0, int(y0))
    x1, y1 = min(W, int(x1)), min(H, int(y1))
    crop = img[y0:y1, x0:x1].copy()

    if include_father or pad > 30:
        cv2.rectangle(crop, (x - x0, y - y0), (x + bw - x0, y + bh - y0), (255, 0, 255), 2)
        if include_father and node.get("father_id") and node["father_id"] in by_id:
            f = by_id[node["father_id"]]
            fx, fy, fbw, fbh = f.get("bbox", [int(f["cx"]) - 30, int(f["cy"]) - 20, 60, 40])
            cv2.rectangle(crop, (fx - x0, fy - y0), (fx + fbw - x0, fy + fbh - y0), (0, 200, 0), 2)
            cv2.line(crop, (int(node["cx"]) - x0, int(node["cy"]) - y0), (int(f["cx"]) - x0, int(f["cy"]) - y0), (0, 220, 255), 2)

    if max(crop.shape[:2]) > 900:
        s = 900.0 / max(crop.shape[:2])
        crop = cv2.resize(crop, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)

    ok, buf = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 92])
    if not ok:
        raise HTTPException(500, "Failed to encode crop")
    return Response(content=buf.tobytes(), media_type="image/jpeg")


@app.get("/api/sessions/{session_id}/export/gedcom")
def api_export_gedcom(session_id: str, mode: str = "reviewed"):
    d = _session_dir(session_id)
    state = json.loads((d / "result.json").read_text(encoding="utf-8")) if mode == "raw" else _load_session_state(d)
    surname = state.get("metadata", {}).get("family_surname", "")
    ged = export_gedcom(state.get("individuals", []), family_surname=surname)
    return Response(
        content=ged.encode("utf-8"),
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{session_id}_{mode}.ged"'},
    )


@app.get("/api/sessions/{session_id}/export/excel")
def api_export_excel(session_id: str, mode: str = "reviewed"):
    d = _session_dir(session_id)
    state = json.loads((d / "result.json").read_text(encoding="utf-8")) if mode == "raw" else _load_session_state(d)
    surname = state.get("metadata", {}).get("family_surname", "")
    out_xlsx = d / f"export_{mode}.xlsx"
    export_excel(state.get("individuals", []), out_xlsx, family_surname=surname)
    return FileResponse(
        out_xlsx,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=f"{session_id}_{mode}.xlsx",
    )


@app.post("/api/sessions/{session_id}/compare")
async def api_compare_reference(
    session_id: str,
    ref_ged: UploadFile = File(...),
    mode: str = Form("reviewed"),
):
    d = _session_dir(session_id)
    state = json.loads((d / "result.json").read_text(encoding="utf-8")) if mode == "raw" else _load_session_state(d)
    surname = state.get("metadata", {}).get("family_surname", "")
    pred_ged = export_gedcom(state.get("individuals", []), family_surname=surname)
    ref_bytes = await ref_ged.read()
    ref_text = ref_bytes.decode("utf-8-sig", errors="replace")

    report = evaluate_trees(
        parse_gedcom_text(pred_ged),
        parse_gedcom_text(ref_text),
        pred_gedcom_text=pred_ged,
        processing_seconds=state.get("metadata", {}).get("processing_seconds"),
    )
    return JSONResponse(report)
