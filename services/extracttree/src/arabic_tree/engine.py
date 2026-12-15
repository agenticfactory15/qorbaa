"""Unified, design-agnostic Arabic Family Tree Extraction Engine.
Strictly isolated from any reference GEDCOM files.
"""
from __future__ import annotations

import json
import math
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pymupdf
from PIL import Image
import re
from rapidocr import EngineType, LangRec, ModelType, OCRVersion, RapidOCR
from rapidocr.ch_ppocr_rec.typings import TextRecInput
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

from .arabic_utils import clean_arabic_display, normalize_arabic
from .gedcom import export_gedcom, validate_gedcom
from .vlm_ollama import DEFAULT_VLM_MODEL, is_ollama_model_available, verify_crops_with_vlm

Image.MAX_IMAGE_PIXELS = None

# Non-person clan/tribe annotation prefixes commonly placed on poster trunks
_NON_PERSON_MARKERS = ("من بني ", "من الوهب", "من آل ", "من قبيلة", "شجرة ", "عائلة ")


def load_artwork(input_path: Path | str, out_png: Path | None = None, target_max_dim: int = 10000) -> tuple[np.ndarray, dict]:
    """Load an image or extract full-resolution artwork from a PDF without unnecessary downsampling."""
    p = Path(input_path)
    meta: dict[str, Any] = {"source_file": str(p)}

    if p.suffix.lower() == ".pdf":
        doc = pymupdf.open(p)
        page = doc[0]
        drawings = page.get_drawings()
        images = page.get_images(full=True)

        if len(drawings) == 0 and len(images) == 1:
            xref = images[0][0]
            pix = pymupdf.Pixmap(doc, xref)
            if pix.n - pix.alpha > 3:
                pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
            meta["extraction_mode"] = "pdf_direct_embedded_image"
        else:
            max_w, max_h = 0, 0
            for im in images:
                base = doc.extract_image(im[0])
                if base.get("width", 0) * base.get("height", 0) > max_w * max_h:
                    max_w, max_h = base.get("width", 0), base.get("height", 0)
            rect = page.rect
            scale = max(max_w / rect.width, max_h / rect.height) if (max_w > 0 and max_h > 0) else (300.0 / 72.0)
            if max(rect.width * scale, rect.height * scale) > target_max_dim:
                scale = target_max_dim / max(rect.width, rect.height)
            pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
            meta["extraction_mode"] = f"pdf_composite_render_scale_{scale:.3f}"

        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
        if pix.n == 4:
            bgr = cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
        elif pix.n == 3:
            bgr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
        else:
            bgr = cv2.cvtColor(arr, cv2.COLOR_GRAY2BGR)
        doc.close()
    else:
        bgr = cv2.imread(str(p))
        if bgr is None:
            pil = Image.open(p).convert("RGB")
            bgr = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
        meta["extraction_mode"] = "direct_image"

    meta["width"] = int(bgr.shape[1])
    meta["height"] = int(bgr.shape[0])
    if out_png is not None:
        out_png.parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(out_png), bgr)
        meta["artwork_png"] = str(out_png)
    return bgr, meta


def _deskew_text_gray(gray: np.ndarray) -> np.ndarray:
    inv = (gray < 175).astype(np.uint8)
    blob = cv2.dilate(inv, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 5)), iterations=1)
    pts = np.column_stack(np.where(blob > 0))
    if pts.shape[0] < 30:
        return gray
    xy = pts[:, ::-1].astype(np.float32)
    (_, _), (rw, rh), angle = cv2.minAreaRect(xy)
    if rw < rh:
        angle += 90.0
    while angle > 45.0:
        angle -= 90.0
    while angle < -45.0:
        angle += 90.0
    if abs(angle) < 1.5 or abs(angle) > 35.0:
        return gray
    h, w = gray.shape[:2]
    M = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
    return cv2.warpAffine(gray, M, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=255)


def _extract_tophat_text_gray(crop_bgr: np.ndarray, crop_mask: np.ndarray) -> np.ndarray | None:
    """Separate crisp foreground text (light-on-dark OR dark-on-light) from node fill.
    Uses clean luminance stretch for flat solid nodes (preserves bold vector strokes & dots!)
    and morphological top-hat ONLY for glossy 3D gradient nodes.
    """
    if np.count_nonzero(crop_mask) < 25:
        return None
    h, w = crop_bgr.shape[:2]
    up_scale = 3.0 if max(h, w) < 110 else (2.0 if max(h, w) < 200 else 1.0)
    if up_scale > 1.0:
        up_bgr = cv2.resize(crop_bgr, None, fx=up_scale, fy=up_scale, interpolation=cv2.INTER_CUBIC)
        up_mask = cv2.resize(crop_mask, None, fx=up_scale, fy=up_scale, interpolation=cv2.INTER_NEAREST)
    else:
        up_bgr, up_mask = crop_bgr, crop_mask

    lab = cv2.cvtColor(up_bgr, cv2.COLOR_BGR2LAB)
    hsv = cv2.cvtColor(up_bgr, cv2.COLOR_BGR2HSV)
    L = lab[:, :, 0].astype(np.float32)
    S = hsv[:, :, 1].astype(np.float32)

    inside_L = L[up_mask > 0]
    med_L = float(np.median(inside_L))
    p98_L = float(np.percentile(inside_L, 98.5))
    p02_L = float(np.percentile(inside_L, 1.5))
    p25_L = float(np.percentile(inside_L, 25))
    p75_L = float(np.percentile(inside_L, 75))
    iqr_L = p75_L - p25_L  # Low IQR = flat solid color; high IQR = 3D glossy gradient!

    is_light_text = (p98_L - med_L) >= (med_L - p02_L)

    if iqr_L < 16.0:
        # Flat solid node fill (e.g. vector ovals/circles/octagons): direct contrast stretch preserves 100% of bold strokes & dots!
        if is_light_text:
            score = np.clip(L - med_L, 0, 255)
        else:
            score = np.clip(med_L - L, 0, 255)
    else:
        # Glossy 3D gradient node (e.g. shaded leaves): local top-hat removes smooth specular highlight!
        k_sz = max(15, min(35, int(min(up_bgr.shape[:2]) * 0.28) | 1))
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_sz, k_sz))
        if is_light_text:
            bg_L = cv2.morphologyEx(L, cv2.MORPH_OPEN, k)
            diff_L = np.clip(L - bg_L, 0, 255)
            bg_S = cv2.morphologyEx(S, cv2.MORPH_CLOSE, k)
            diff_S = np.clip(bg_S - S, 0, 255)
            score = diff_L + 0.35 * diff_S
        else:
            bg_L = cv2.morphologyEx(L, cv2.MORPH_CLOSE, k)
            score = np.clip(bg_L - L, 0, 255)

    score[up_mask == 0] = 0.0
    vals = score[up_mask > 0]
    if vals.size == 0:
        return None
    max_sc = float(np.percentile(vals, 99.5))
    if max_sc < 16.0:
        return None

    norm = np.clip((score - 0.25 * max_sc) / max(0.65 * max_sc, 10.0), 0.0, 1.0)
    return ((1.0 - norm) * 255.0).astype(np.uint8)


def _format_for_rec(gray: np.ndarray) -> np.ndarray | None:
    ys, xs = np.where(gray < 175)
    if ys.size < 25:
        return None
    y0, y1 = max(0, int(ys.min()) - 6), min(gray.shape[0], int(ys.max()) + 7)
    x0, x1 = max(0, int(xs.min()) - 8), min(gray.shape[1], int(xs.max()) + 9)
    tight = gray[y0:y1, x0:x1]
    padded = cv2.copyMakeBorder(tight, 10, 10, 18, 18, cv2.BORDER_CONSTANT, value=255)
    scale = min(max(48.0 / max(padded.shape[0], 1), 0.5), 2.0)
    padded = cv2.resize(padded, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
    return cv2.cvtColor(padded, cv2.COLOR_GRAY2BGR)


def _split_horizontal_lines(gray: np.ndarray) -> list[np.ndarray]:
    """Detect if a clean black-on-white upright crop contains 2 stacked horizontal Arabic lines (e.g. عبد / الرحمن or الله / عبد)."""
    ys, xs = np.where(gray < 175)
    if ys.size < 30:
        return []
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    sub = gray[y0:y1, x0:x1]
    sh, sw = sub.shape
    if sh < 24 or sh / max(sw, 1) < 0.45:
        return [sub]

    # Row ink projection
    proj = (sub < 175).sum(axis=1).astype(np.float32)
    # Look for a clear minimum valley in the middle 25%..75% of height
    mid_a, mid_b = int(sh * 0.25), int(sh * 0.75)
    if mid_b <= mid_a:
        return [sub]
    valley_rel = int(np.argmin(proj[mid_a:mid_b]))
    valley_y = mid_a + valley_rel
    valley_val = float(proj[valley_y])
    top_peak = float(proj[:valley_y].max()) if valley_y > 2 else 0.0
    bot_peak = float(proj[valley_y + 1:].max()) if valley_y + 2 < sh else 0.0

    # Clear 2-line split when valley has low ink compared to both top and bottom peaks
    if top_peak > 5 and bot_peak > 5 and valley_val <= min(top_peak, bot_peak) * 0.28:
        top_part = sub[:valley_y, :]
        bot_part = sub[valley_y + 1:, :]
        if (top_part < 175).sum() >= 18 and (bot_part < 175).sum() >= 18:
            return [top_part, bot_part]
    return [sub]


def _arabic_rank(s: str, sc: float) -> float:
    ar = sum(1 for c in s if "\u0600" <= c <= "\u06FF")
    if ar < 2:
        return sc - 0.5
    return sc + 0.1 * (ar / max(len(s.strip()), 1))


_STRAY_PUNCT_RE = re.compile(r"[<>|\[\]{}()_•·~`^\"'.,:;!?/\\$–—\-0-9٠-٩A-Za-z]+")


def _clean_ocr_noise(txt: str) -> str:
    """Remove stray non-Arabic punctuation/digits from OCR output without dictionary-altering Arabic letters."""
    s = clean_arabic_display(txt).replace("\u0640", "")
    if sum(1 for c in s if "\u0600" <= c <= "\u06FF") >= 2:
        s = _STRAY_PUNCT_RE.sub(" ", s)
        s = clean_arabic_display(s)
    return s


def _rec_single(ocr_rec: RapidOCR, bgr: np.ndarray) -> tuple[str, float]:
    r = ocr_rec(bgr)
    txt = _clean_ocr_noise(r.txts[0]) if (r and r.txts) else ""
    sc = float(r.scores[0]) if (r and r.scores) else 0.0
    return txt, sc


def _rec_batch(ocr_rec: RapidOCR, imgs: list[np.ndarray]) -> list[tuple[str, float]]:
    """Fast batched ONNX recognition via RapidOCR's TextRecInput."""
    if not imgs:
        return []
    if ocr_rec.text_rec is None:
        ocr_rec(imgs[0])
    res = ocr_rec.text_rec(TextRecInput(img=imgs))
    txts = res.txts if (res and res.txts) else [""] * len(imgs)
    scores = res.scores if (res and res.scores) else [0.0] * len(imgs)
    return [(_clean_ocr_noise(t), float(s)) for t, s in zip(txts, scores)]


def _recognize_node_universal(
    ocr_rec: RapidOCR,
    img: np.ndarray,
    cnt: np.ndarray,
    rect,
    is_mostly_horizontal: bool = False,
) -> tuple[str, float, list[dict], np.ndarray]:
    """Recognize Arabic name inside a node blob, handling BOTH upright (1-line & 2-line stacked) AND rotated leaves!
    Returns (best_text, best_score, alternatives, raw_upright_crop_for_vlm_or_ui).
    """
    H, W = img.shape[:2]
    x, y, bw, bh = cv2.boundingRect(cnt)
    pad = 8
    x0, y0 = max(0, x - pad), max(0, y - pad)
    x1, y1 = min(W, x + bw + pad), min(H, y + bh + pad)
    raw_upright = img[y0:y1, x0:x1].copy()

    # Build local mask for upright crop
    loc_mask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
    shifted = cnt - np.array([[[x0, y0]]])
    cv2.drawContours(loc_mask, [shifted], -1, 255, -1)
    if bw > 14 and bh > 14:
        loc_mask = cv2.erode(loc_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)

    candidates: list[tuple[str, float, str]] = []

    # Path 1: Upright 0° (with 2-line stacked support!)
    up_gray = _extract_tophat_text_gray(raw_upright, loc_mask)
    if up_gray is not None:
        lines = _split_horizontal_lines(up_gray)
        if len(lines) == 2:
            b1, b2 = _format_for_rec(lines[0]), _format_for_rec(lines[1])
            if b1 is not None and b2 is not None:
                t1, s1 = _rec_single(ocr_rec, b1)
                t2, s2 = _rec_single(ocr_rec, b2)
                if t1 and t2:
                    # Reverential calligraphic stacking: "الله" on top of "عبد" -> "عبد الله"
                    n1, n2 = normalize_arabic(t1), normalize_arabic(t2)
                    if n1 == "الله" and n2 == "عبد":
                        joined = f"{t2} {t1}"
                    else:
                        joined = f"{t1} {t2}"
                    candidates.append((joined, min(s1, s2), "upright_2line"))
        else:
            b0 = _format_for_rec(up_gray)
            if b0 is not None:
                t0, s0 = _rec_single(ocr_rec, b0)
                if t0:
                    candidates.append((t0, s0, "upright_1line"))

    best_so_far = max((_arabic_rank(t, s) for t, s, _ in candidates), default=-1.0)

    # Path 2: Major-axis rotated 0° & 180° (essential for tilted organic leaves like m.pdf!)
    # Skip if poster is horizontal AND upright already scored >= 0.90
    if not (is_mostly_horizontal and best_so_far >= 0.95):
        (cx, cy), (rw, rh), angle = rect
        if rw < rh:
            rw, rh = rh, rw
            angle += 90.0
        # Only worth rotating if elongated or upright wasn't confident
        if best_so_far < 0.95:
            rpad = 12
            wp = max(int(round(rw)) + 2 * rpad, 36)
            hp = max(int(round(rh)) + 2 * rpad, 36)
            M = cv2.getRotationMatrix2D((cx, cy), angle, 1.0)
            M[0, 2] += wp / 2.0 - cx
            M[1, 2] += hp / 2.0 - cy
            # Warp from local padded ROI for speed (instead of full 6000x8600 image!)
            roi_pad = int(max(rw, rh)) + 24
            rx0, ry0 = max(0, int(cx) - roi_pad), max(0, int(cy) - roi_pad)
            rx1, ry1 = min(W, int(cx) + roi_pad), min(H, int(cy) + roi_pad)
            sub_img = img[ry0:ry1, rx0:rx1]
            sub_mask = np.zeros((ry1 - ry0, rx1 - rx0), dtype=np.uint8)
            cv2.drawContours(sub_mask, [cnt - np.array([[[rx0, ry0]]])], -1, 255, -1)
            sub_mask = cv2.erode(sub_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)

            M_sub = cv2.getRotationMatrix2D((cx - rx0, cy - ry0), angle, 1.0)
            M_sub[0, 2] += wp / 2.0 - (cx - rx0)
            M_sub[1, 2] += hp / 2.0 - (cy - ry0)
            rot_bgr = cv2.warpAffine(sub_img, M_sub, (wp, hp), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
            rot_mask = cv2.warpAffine(sub_mask, M_sub, (wp, hp), flags=cv2.INTER_NEAREST)

            rot_gray = _extract_tophat_text_gray(rot_bgr, rot_mask)
            if rot_gray is not None:
                rot_gray = _deskew_text_gray(rot_gray)
                b_rot0 = _format_for_rec(rot_gray)
                if b_rot0 is not None:
                    tr0, sr0 = _rec_single(ocr_rec, b_rot0)
                    if tr0:
                        candidates.append((tr0, sr0, "rotated_0"))
                    tr180, sr180 = _rec_single(ocr_rec, cv2.rotate(b_rot0, cv2.ROTATE_180))
                    if tr180:
                        candidates.append((tr180, sr180, "rotated_180"))
                # Use deskewed color crop for VLM/UI if rotated beat upright!
                if candidates and candidates[-1][2].startswith("rotated"):
                    raw_upright = rot_bgr if _arabic_rank(candidates[-1][0], candidates[-1][1]) >= best_so_far else raw_upright

    if not candidates:
        return "", 0.0, [], raw_upright

    # Sort unique readings by Arabic-weighted rank
    candidates.sort(key=lambda item: _arabic_rank(item[0], item[1]), reverse=True)
    best_txt, best_sc, _ = candidates[0]
    seen_norms = {normalize_arabic(best_txt)}
    alts = []
    for t, s, mode in candidates[1:]:
        nt = normalize_arabic(t)
        if nt and nt not in seen_norms and sum(1 for c in t if "\u0600" <= c <= "\u06FF") >= 2:
            seen_norms.add(nt)
            alts.append({"text": t, "score": round(s, 4), "source": mode})
    return best_txt, best_sc, alts[:3], raw_upright


def _split_merged_contours(node_mask: np.ndarray, min_area: float, max_area: float) -> list[np.ndarray]:
    contours, _ = cv2.findContours(node_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    valid_areas = [cv2.contourArea(c) for c in contours if min_area <= cv2.contourArea(c) <= max_area]
    med_area = float(np.median(valid_areas)) if valid_areas else 900.0
    out: list[np.ndarray] = []

    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < min_area or area > max_area:
            continue
        # Only attempt watershed splitting when elongated/concave AND > 2.1x median (preserves round big ancestor circles!)
        if area <= med_area * 2.1:
            out.append(cnt)
            continue
        hull_area = max(cv2.contourArea(cv2.convexHull(cnt)), 1.0)
        solidity = area / hull_area
        # Big single ancestor circles/octagons have high solidity (> 0.90)
        if solidity > 0.90:
            out.append(cnt)
            continue
        x, y, w, h = cv2.boundingRect(cnt)
        sub = np.zeros((h + 4, w + 4), dtype=np.uint8)
        cv2.drawContours(sub, [cnt - np.array([[[x - 2, y - 2]]])], -1, 255, -1)
        dt = cv2.distanceTransform(sub, cv2.DIST_L2, 5)
        peaks = (dt > float(dt.max()) * 0.52).astype(np.uint8) * 255
        n_p, labels = cv2.connectedComponents(peaks)
        if n_p - 1 >= 2:
            markers = labels.astype(np.int32)
            cv2.watershed(cv2.cvtColor(sub, cv2.COLOR_GRAY2BGR), markers)
            for lbl in range(1, n_p):
                part = cv2.bitwise_and((markers == lbl).astype(np.uint8) * 255, sub)
                pcs, _ = cv2.findContours(part, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                for pc in pcs:
                    if cv2.contourArea(pc) >= min_area:
                        out.append(pc + np.array([[[x - 2, y - 2]]]))
        else:
            out.append(cnt)
    return out


def _build_grid_graph(cost_map: np.ndarray, node_core: np.ndarray | None = None) -> coo_matrix:
    """Build 8-connected sparse pixel graph, blocking direct leaf-to-leaf hopping without a branch."""
    h, w = cost_map.shape
    idx = np.arange(h * w, dtype=np.int32).reshape(h, w)
    rows, cols, vals = [], [], []
    offsets = [(0, 1, 1.0), (1, 0, 1.0), (1, 1, 1.414), (1, -1, 1.414)]
    for dy, dx, mult in offsets:
        y0, y1 = max(0, -dy), min(h, h - dy)
        x0, x1 = max(0, -dx), min(w, w - dx)
        u = idx[y0:y1, x0:x1].ravel()
        v = idx[y0 + dy:y1 + dy, x0 + dx:x1 + dx].ravel()
        w_uv = 0.5 * (cost_map[y0:y1, x0:x1] + cost_map[y0 + dy:y1 + dy, x0 + dx:x1 + dx]).ravel() * mult
        if node_core is not None:
            lu = node_core[y0:y1, x0:x1].ravel()
            lv = node_core[y0 + dy:y1 + dy, x0 + dx:x1 + dx].ravel()
            # Prohibit hopping directly between two different touching leaves without traversing a branch!
            direct_hop = (lu > 0) & (lv > 0) & (lu != lv)
            w_uv[direct_hop] = 120.0
        rows.extend([u, v])
        cols.extend([v, u])
        vals.extend([w_uv, w_uv])
    return coo_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(h * w, h * w)).tocsr()


def compute_full_ancestral_names(individuals: list[dict], family_surname: str = "") -> None:
    """Recompute inferred full ancestral names ('محمد بن إبراهيم بن سالم...') for all individuals."""
    by_id = {ind["id"]: ind for ind in individuals}
    for ind in individuals:
        parts = []
        cur = ind
        seen = set()
        while cur and cur["id"] not in seen and len(parts) < 25:
            seen.add(cur["id"])
            name = clean_arabic_display(cur.get("name", ""))
            if name:
                parts.append(name)
            fid = cur.get("father_id")
            cur = by_id.get(fid) if fid else None
        full = " بن ".join(parts)
        if family_surname and full and not full.endswith(family_surname):
            full = f"{full} {family_surname}"
        ind["full_ancestral_name"] = full


def extract_family_tree(
    input_path: Path | str,
    output_dir: Path | str | None = None,
    use_vlm: bool = True,
    vlm_model: str = DEFAULT_VLM_MODEL,
    family_surname: str = "",
) -> dict[str, Any]:
    """End-to-end standalone extraction: PDF/Image -> structured JSON + crops + overlay + draft GEDCOM 5.5.1."""
    t_start = time.time()
    out_dir = Path(output_dir) if output_dir else None
    if out_dir:
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "crops").mkdir(exist_ok=True)

    img, art_meta = load_artwork(input_path, out_png=(out_dir / "artwork_full.png") if out_dir else None)
    H, W = img.shape[:2]

    # Work at <= 3200px max side for fast layer separation, then crop OCR from FULL-RES img!
    seg_scale = min(1.0, 4400.0 / max(H, W))
    seg_img = cv2.resize(img, None, fx=seg_scale, fy=seg_scale, interpolation=cv2.INTER_AREA) if seg_scale < 1.0 else img
    sh, sw = seg_img.shape[:2]

    hsv = cv2.cvtColor(seg_img, cv2.COLOR_BGR2HSV)
    lab = cv2.cvtColor(seg_img, cv2.COLOR_BGR2LAB)
    H_ch, S_ch, V_ch = hsv[:, :, 0], hsv[:, :, 1], hsv[:, :, 2]

    # 1. Adaptive Background & Layer Separation
    # Sample interior margins to detect background color (works for parchment, white sky, or light posters)
    bg_samples = np.vstack([
        lab[int(sh * 0.25):int(sh * 0.70), int(sw * 0.12):int(sw * 0.16)].reshape(-1, 3),
        lab[int(sh * 0.25):int(sh * 0.70), int(sw * 0.84):int(sw * 0.88)].reshape(-1, 3),
    ])
    bg_lab = np.median(bg_samples, axis=0)
    dist_bg = np.linalg.norm(lab.astype(np.float32) - bg_lab.astype(np.float32), axis=2)

    # Foreground includes ALL non-background tree artwork (solid trunks, highlights, branches, and colored nodes)
    # Dark branches (brown/black/golden-brown trunk)
    is_dark_or_trunk = (
        ((V_ch < 105) & (S_ch < 225) & (dist_bg > 18))
        | ((H_ch <= 30) & (V_ch < 165) & (S_ch > 45) & (dist_bg > 22))
    )
    dark_branch = is_dark_or_trunk.astype(np.uint8) * 255

    # Chromatic colored nodes (greens, teals, blues, olives, yellows, bright golds/tans, rust-orange leaves)
    # Note: keep warm brown trunk hues (H 17..23, V < 160) strictly in the branch layer!
    is_node_color = (
        ((H_ch >= 24) & (H_ch <= 135) & (S_ch >= 32) & (V_ch >= 32) & (dist_bg > 18))
        | ((H_ch >= 4) & (H_ch <= 16) & (S_ch >= 115) & (V_ch >= 100) & (dist_bg > 22))
        | ((H_ch >= 12) & (H_ch <= 26) & (S_ch >= 45) & (V_ch >= 162) & (dist_bg > 22))
    )
    node_all = is_node_color.astype(np.uint8) * 255

    # Exclude outer poster frame/title/footer margins (top 14%, bottom 13% for grass/footer, side 3%)
    roi = np.zeros((sh, sw), dtype=np.uint8)
    roi[int(sh * 0.14):int(sh * 0.86), int(sw * 0.03):int(sw * 0.97)] = 255
    dark_branch = cv2.bitwise_and(dark_branch, roi)
    node_all = cv2.bitwise_and(node_all, roi)

    # Largest connected component of (branches U colored_nodes) = THE TREE!
    tree_union = cv2.bitwise_or(dark_branch, node_all)
    num_cc, cc_labels, cc_stats, _ = cv2.connectedComponentsWithStats(
        cv2.dilate(tree_union, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1), connectivity=8
    )
    tree_cc = 1 + int(np.argmax(cc_stats[1:, cv2.CC_STAT_AREA]))
    tree_mask = ((cc_labels == tree_cc) & (tree_union > 0)).astype(np.uint8) * 255
    # Fill tiny interior holes inside the thick trunk (e.g., white text letters inside trunk)
    ff_t = tree_mask.copy()
    cv2.floodFill(ff_t, np.zeros((sh + 2, sw + 2), np.uint8), (0, 0), 255)
    t_holes = cv2.bitwise_not(ff_t)
    nt_h, th_lbl, th_st, _ = cv2.connectedComponentsWithStats(t_holes)
    small_th = th_st[:, cv2.CC_STAT_AREA] < int(2500 * (seg_scale ** 2) + 800)
    small_th[0] = False
    tree_mask[small_th[th_lbl]] = 255

    # Node mask inside tree_mask, vectorized hole filling (for text inside leaves/ovals)
    node_mask = cv2.bitwise_and(node_all, tree_mask)
    node_mask = cv2.morphologyEx(node_mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)
    ff = node_mask.copy()
    cv2.floodFill(ff, np.zeros((sh + 2, sw + 2), np.uint8), (0, 0), 255)
    holes = cv2.bitwise_not(ff)
    n_h, h_lbl, h_st, _ = cv2.connectedComponentsWithStats(holes)
    small_hole = h_st[:, cv2.CC_STAT_AREA] < int(1200 * (seg_scale ** 2) + 350)
    small_hole[0] = False
    node_mask[small_hole[h_lbl]] = 255
    node_mask = cv2.morphologyEx(node_mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)

    min_leaf_area = max(120.0, 180.0 * (seg_scale ** 2))
    max_leaf_area = 85000.0
    leaf_contours_seg = _split_merged_contours(node_mask, min_leaf_area, max_leaf_area)

    # Heuristic: check if this poster has mostly large/dense upright ovals (>300 nodes -> fast upright-first mode)
    is_mostly_horizontal = len(leaf_contours_seg) > 300

    # Initialize RapidOCR PP-OCRv5 Arabic (ONNX Runtime CPU, Apache-2.0)
    ocr_rec = RapidOCR(
        params={
            "Global.use_det": False,
            "Global.use_cls": False,
            "Global.use_rec": True,
            "Rec.engine_type": EngineType.ONNXRUNTIME,
            "Rec.ocr_version": OCRVersion.PPOCRV5,
            "Rec.lang_type": LangRec.ARABIC,
            "Rec.model_type": ModelType.MOBILE,
            "Rec.rec_batch_num": 32,
        }
    )
    ocr_det_rec = RapidOCR(
        params={
            "Det.engine_type": EngineType.ONNXRUNTIME,
            "Det.ocr_version": OCRVersion.PPOCRV5,
            "Det.model_type": ModelType.MOBILE,
            "Det.box_thresh": 0.25,
            "Det.thresh": 0.22,
            "Rec.engine_type": EngineType.ONNXRUNTIME,
            "Rec.ocr_version": OCRVersion.PPOCRV5,
            "Rec.lang_type": LangRec.ARABIC,
            "Rec.model_type": ModelType.MOBILE,
            "Global.use_cls": False,
        }
    )

    nodes: list[dict[str, Any]] = []
    vlm_queue: list[tuple[str, np.ndarray]] = []
    inv_seg = 1.0 / seg_scale

    # A. Recognize colored leaf/oval/circle nodes (FAST BATCHED ONNX!)
    prepared_leaves: list[dict[str, Any]] = []
    upright_batch_imgs: list[np.ndarray] = []
    upright_batch_meta: list[tuple[int, int]] = []  # (leaf_idx, line_idx: 0 for single, 1/2 for 2-line)

    for cnt_s in leaf_contours_seg:
        cnt = np.round(cnt_s.astype(np.float32) * inv_seg).astype(np.int32)
        rect = cv2.minAreaRect(cnt)
        (cx, cy), (rw, rh), _ = rect
        long_s, short_s = max(rw, rh), min(rw, rh)
        if long_s < 18 or short_s < 9 or long_s / max(short_s, 1) > 5.5:
            continue

        x, y, bw, bh = cv2.boundingRect(cnt)
        pad = 8
        x0, y0 = max(0, x - pad), max(0, y - pad)
        x1, y1 = min(W, x + bw + pad), min(H, y + bh + pad)
        raw_upright = img[y0:y1, x0:x1].copy()

        loc_mask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
        cv2.drawContours(loc_mask, [cnt - np.array([[[x0, y0]]])], -1, 255, -1)
        if bw > 14 and bh > 14:
            loc_mask = cv2.erode(loc_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)

        l_idx = len(prepared_leaves)
        up_gray = _extract_tophat_text_gray(raw_upright, loc_mask)
        is_2line = False
        if up_gray is not None:
            lines = _split_horizontal_lines(up_gray)
            if len(lines) == 2:
                b1, b2 = _format_for_rec(lines[0]), _format_for_rec(lines[1])
                if b1 is not None and b2 is not None:
                    is_2line = True
                    upright_batch_imgs.extend([b1, b2])
                    upright_batch_meta.extend([(l_idx, 1), (l_idx, 2)])
            if not is_2line:
                b0 = _format_for_rec(up_gray)
                if b0 is not None:
                    upright_batch_imgs.append(b0)
                    upright_batch_meta.append([(l_idx, 0)][0])

        prepared_leaves.append({
            "cnt": cnt, "cnt_s": cnt_s, "rect": rect,
            "cx": float(cx), "cy": float(cy), "bbox": [int(x), int(y), int(bw), int(bh)],
            "raw_crop": raw_upright, "cands": [], "line1": None, "line2": None,
        })

    # Batch pass 1: Upright crops (all 1-line & 2-line stacked Arabic names in ONE batched ONNX sweep!)
    up_out = _rec_batch(ocr_rec, upright_batch_imgs)
    for (l_idx, line_no), (t, s) in zip(upright_batch_meta, up_out):
        lf = prepared_leaves[l_idx]
        if line_no == 0 and t:
            lf["cands"].append((t, s, "upright_1line"))
        elif line_no == 1:
            lf["line1"] = (t, s)
        elif line_no == 2:
            lf["line2"] = (t, s)

    for lf in prepared_leaves:
        if lf["line1"] and lf["line2"]:
            t1, s1 = lf["line1"]
            t2, s2 = lf["line2"]
            if t1 and t2:
                n1, n2 = normalize_arabic(t1), normalize_arabic(t2)
                joined = f"{t2} {t1}" if (n1 == "الله" and n2 == "عبد") else f"{t1} {t2}"
                lf["cands"].append((joined, min(s1, s2), "upright_2line"))

    # Batch pass 2: Major-axis rotated 0° & 180° ONLY for leaves where upright wasn't confident!
    rot_thresh = 0.72 if is_mostly_horizontal else 0.94
    rot_batch_imgs: list[np.ndarray] = []
    rot_batch_meta: list[tuple[int, str]] = []
    for l_idx, lf in enumerate(prepared_leaves):
        best_up = max((_arabic_rank(t, s) for t, s, _ in lf["cands"]), default=-1.0)
        if best_up >= rot_thresh:
            continue
        cnt = lf["cnt"]
        (cx, cy), (rw, rh), angle = lf["rect"]
        if rw < rh:
            rw, rh = rh, rw
            angle += 90.0
        rpad = 12
        wp, hp = max(int(round(rw)) + 2 * rpad, 36), max(int(round(rh)) + 2 * rpad, 36)
        roi_pad = int(max(rw, rh)) + 24
        rx0, ry0 = max(0, int(cx) - roi_pad), max(0, int(cy) - roi_pad)
        rx1, ry1 = min(W, int(cx) + roi_pad), min(H, int(cy) + roi_pad)
        sub_img = img[ry0:ry1, rx0:rx1]
        sub_mask = np.zeros((ry1 - ry0, rx1 - rx0), dtype=np.uint8)
        cv2.drawContours(sub_mask, [cnt - np.array([[[rx0, ry0]]])], -1, 255, -1)
        sub_mask = cv2.erode(sub_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)
        M_sub = cv2.getRotationMatrix2D((cx - rx0, cy - ry0), angle, 1.0)
        M_sub[0, 2] += wp / 2.0 - (cx - rx0)
        M_sub[1, 2] += hp / 2.0 - (cy - ry0)
        rot_bgr = cv2.warpAffine(sub_img, M_sub, (wp, hp), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        rot_mask = cv2.warpAffine(sub_mask, M_sub, (wp, hp), flags=cv2.INTER_NEAREST)
        rot_gray = _extract_tophat_text_gray(rot_bgr, rot_mask)
        if rot_gray is not None:
            rot_gray = _deskew_text_gray(rot_gray)
            b_rot0 = _format_for_rec(rot_gray)
            if b_rot0 is not None:
                rot_batch_imgs.append(b_rot0)
                rot_batch_meta.append((l_idx, "rotated_0"))
                rot_batch_imgs.append(cv2.rotate(b_rot0, cv2.ROTATE_180))
                rot_batch_meta.append((l_idx, "rotated_180"))
                lf["rot_crop"] = rot_bgr

    rot_out = _rec_batch(ocr_rec, rot_batch_imgs)
    for (l_idx, mode), (t, s) in zip(rot_batch_meta, rot_out):
        if t:
            prepared_leaves[l_idx]["cands"].append((t, s, mode))

    for lf in prepared_leaves:
        cands = lf["cands"]
        if cands:
            cands.sort(key=lambda item: _arabic_rank(item[0], item[1]), reverse=True)
            txt, sc, best_mode = cands[0]
            seen_norms = {normalize_arabic(txt)}
            alts = []
            for t, s, mode in cands[1:]:
                nt = normalize_arabic(t)
                if nt and nt not in seen_norms and sum(1 for c in t if "\u0600" <= c <= "\u06FF") >= 2:
                    seen_norms.add(nt)
                    alts.append({"text": t, "score": round(s, 4), "source": mode})
            alts = alts[:3]
            raw_crop = lf.get("rot_crop", lf["raw_crop"]) if best_mode.startswith("rotated") else lf["raw_crop"]
        else:
            txt, sc, alts, raw_crop = "", 0.0, [], lf["raw_crop"]

        ar_chars = sum(1 for c in txt if "\u0600" <= c <= "\u06FF")
        if ar_chars < 2 and cv2.contourArea(lf["cnt_s"]) < min_leaf_area * 1.5:
            continue

        nid = f"n{len(nodes) + 1}"
        node = {
            "id": nid,
            "kind": "leaf",
            "name": txt or "غير واضح",
            "raw_ocr_name": txt,
            "name_confidence": round(sc, 4),
            "alternatives": alts,
            "cx": round(lf["cx"], 1),
            "cy": round(lf["cy"], 1),
            "bbox": lf["bbox"],
            "cnt_seg": lf["cnt_s"],
            "sex": "M",
            "review_status": "unreviewed",
            "needs_review": sc < 0.88 or ar_chars < 2,
            "uncertainty_reason": "" if sc >= 0.88 else "انخفاض ثقة قراءة الاسم (OCR)",
        }
        nodes.append(node)
        if out_dir:
            crop_file = f"crops/{nid}.png"
            cv2.imwrite(str(out_dir / crop_file), raw_crop)
            node["crop_path"] = crop_file
        if use_vlm and (sc < 0.85 or ar_chars < 2):
            vlm_queue.append((nid, raw_crop))

    # B. Detect Trunk Horizontal Ancestor Stack & On-Branch White Text
    branch_only = cv2.bitwise_and(tree_mask, cv2.bitwise_not(cv2.dilate(node_mask, np.ones((5, 5), np.uint8))))
    dist_seg = cv2.distanceTransform(tree_mask, cv2.DIST_L2, 5)
    max_r = float(dist_seg.max())
    # Keep ONLY the single largest connected component of trunk_core in the lower half (= THE MAIN TRUNK!)
    trunk_core = (dist_seg > max_r * 0.35).astype(np.uint8)
    trunk_core[: int(sh * 0.40), :] = 0
    nt_cc, t_lbl, t_st, _ = cv2.connectedComponentsWithStats(trunk_core)
    if nt_cc > 1:
        best_t = 1 + int(np.argmax(t_st[1:, cv2.CC_STAT_AREA]))
        trunk_core = (t_lbl == best_t).astype(np.uint8)
    ty, tx = np.where(trunk_core > 0)

    trunk_nodes_added: list[tuple[float, str, str]] = []
    if ty.size > 0:
        ty0 = max(0, int(ty.min() * inv_seg) - 60)
        ty1 = min(H, int(ty.max() * inv_seg) + 40)
        tx0 = max(0, int(tx.min() * inv_seg) - 140)
        tx1 = min(W, int(tx.max() * inv_seg) + 140)

        # Run native 1.0x trunk detection (reliably catches all vertical trunk lines like m.pdf!)
        trunk_det = ocr_det_rec(img[ty0:ty1, tx0:tx1])
        if trunk_det and trunk_det.boxes is not None:
            for box, txt, sc in zip(trunk_det.boxes, trunk_det.txts, trunk_det.scores):
                pts = np.array(box, dtype=np.float32)
                pts[:, 0] += tx0
                pts[:, 1] += ty0
                cx, cy = float(pts[:, 0].mean()), float(pts[:, 1].mean())
                cy_s, cx_s = min(sh - 1, int(cy * seg_scale)), min(sw - 1, int(cx * seg_scale))
                # Must sit solidly on the thick trunk (check 15x15 neighborhood so white-text holes don't zero out dist!)
                nb = dist_seg[max(0, cy_s - 7):min(sh, cy_s + 8), max(0, cx_s - 7):min(sw, cx_s + 8)]
                if nb.size == 0 or float(nb.max()) < max_r * 0.22:
                    continue
                # Skip if already inside an existing colored leaf/octagon bbox (e.g. d.pdf's gold octagon)
                if any(n["bbox"][0] <= cx <= n["bbox"][0] + n["bbox"][2] and n["bbox"][1] <= cy <= n["bbox"][1] + n["bbox"][3] for n in nodes):
                    continue
                bw_t = float(pts[:, 0].max() - pts[:, 0].min())
                bh_t = float(pts[:, 1].max() - pts[:, 1].min())
                txt_c = clean_arabic_display(txt)
                ar = sum(1 for c in txt_c if "\u0600" <= c <= "\u06FF")
                if ar < 2 or bh_t > bw_t * 1.4:
                    continue
                if any(mk in txt_c for mk in _NON_PERSON_MARKERS) or txt_c.startswith("من ") or "الحميد" in txt_c:
                    continue
                if any(abs(n["cx"] - cx) < 30 and abs(n["cy"] - cy) < 30 for n in nodes):
                    continue
                nid = f"n{len(nodes) + 1}"
                x0_b, y0_b = max(0, int(pts[:, 0].min()) - 6), max(0, int(pts[:, 1].min()) - 6)
                x1_b, y1_b = min(W, int(pts[:, 0].max()) + 6), min(H, int(pts[:, 1].max()) + 6)
                crop_t = img[y0_b:y1_b, x0_b:x1_b].copy()
                node = {
                    "id": nid,
                    "kind": "trunk_text",
                    "name": txt_c,
                    "raw_ocr_name": txt_c,
                    "name_confidence": round(float(sc), 4),
                    "alternatives": [],
                    "cx": round(cx, 1),
                    "cy": round(cy, 1),
                    "bbox": [x0_b, y0_b, x1_b - x0_b, y1_b - y0_b],
                    "cnt_seg": (pts * seg_scale).astype(np.int32).reshape(-1, 1, 2),
                    "sex": "M",
                    "review_status": "unreviewed",
                    "needs_review": float(sc) < 0.88,
                    "uncertainty_reason": "" if float(sc) >= 0.88 else "انخفاض ثقة قراءة اسم الجذع",
                }
                nodes.append(node)
                trunk_nodes_added.append((cy, nid, txt_c))
                if out_dir:
                    crop_file = f"crops/{nid}.png"
                    cv2.imwrite(str(out_dir / crop_file), crop_t)
                    node["crop_path"] = crop_file

        # C. Rotated bright-white text directly on thick branches (only when tree has < 400 leaves or white-on-branch exists)
        min_trunk_y_seg = int(min((y for y, _, _ in trunk_nodes_added), default=H * 0.65) * seg_scale)
        branch_interior = cv2.erode(branch_only, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)
        thick_branch = ((branch_interior > 0) & (dist_seg >= 4.0)).astype(np.uint8) * 255
        white_on_branch = ((S_ch < 50) & (V_ch > 205) & (thick_branch > 0)).astype(np.uint8) * 255
        if trunk_nodes_added:
            white_on_branch[max(0, min_trunk_y_seg - 16):, :] = 0

        if np.count_nonzero(white_on_branch) > 250:
            wb = cv2.morphologyEx(white_on_branch, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)), iterations=1)
            wb = cv2.dilate(wb, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)
            b_cnts, _ = cv2.findContours(wb, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            b_blobs = []
            for cnt in b_cnts:
                area = cv2.contourArea(cnt)
                if area < 45:
                    continue
                M_m = cv2.moments(cnt)
                b_blobs.append((cnt, M_m["m10"] / max(M_m["m00"], 1), M_m["m01"] / max(M_m["m00"], 1), area))

            n_b = len(b_blobs)
            parent_uf = list(range(n_b))
            def find_uf(a: int) -> int:
                while parent_uf[a] != a:
                    parent_uf[a] = parent_uf[parent_uf[a]]
                    a = parent_uf[a]
                return a
            for i in range(n_b):
                for j in range(i + 1, n_b):
                    if abs(b_blobs[i][1] - b_blobs[j][1]) > 140 or abs(b_blobs[i][2] - b_blobs[j][2]) > 140:
                        continue
                    pts_i = b_blobs[i][0].reshape(-1, 2)
                    pts_j = b_blobs[j][0].reshape(-1, 2)
                    if float(np.min(np.linalg.norm(pts_i[:, None, :] - pts_j[None, :, :], axis=2))) < 18.0:
                        ri, rj = find_uf(i), find_uf(j)
                        if ri != rj:
                            parent_uf[rj] = ri

            groups: dict[int, list[np.ndarray]] = {}
            for i in range(n_b):
                groups.setdefault(find_uf(i), []).append(b_blobs[i][0])

            for g_cnts in groups.values():
                merged = np.vstack(g_cnts)
                hull_s = cv2.convexHull(merged)
                if cv2.contourArea(hull_s) < 350:
                    continue
                rect_s = cv2.minAreaRect(merged)
                (cx_s, cy_s), (rw_s, rh_s), angle_s = rect_s
                w_r, h_r, ang = rw_s, rh_s, angle_s
                if w_r < h_r:
                    w_r, h_r = h_r, w_r
                    ang += 90.0
                pad_b = 16
                wp, hp = max(int(round(w_r)) + 2 * pad_b, 40), max(int(round(h_r)) + 2 * pad_b, 40)
                M = cv2.getRotationMatrix2D((cx_s, cy_s), ang, 1.0)
                M[0, 2] += wp / 2.0 - cx_s
                M[1, 2] += hp / 2.0 - cy_s
                crop_w = cv2.warpAffine(white_on_branch, M, (wp, hp), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
                crop_color = cv2.warpAffine(seg_img, M, (wp, hp), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
                gray_b = 255 - crop_w
                b_rec = _format_for_rec(gray_b)
                txt, sc = ("", 0.0)
                alts = []
                if b_rec is not None:
                    # Test normal aspect AND horizontally compressed (handles stretched kashida like عــــلــــي and ســــالــــم!)
                    b_cands = []
                    for img_var, tag_v in [(b_rec, "norm"), (cv2.resize(b_rec, (max(int(b_rec.shape[1] * 0.55), 32), b_rec.shape[0]), interpolation=cv2.INTER_AREA), "comp")]:
                        t0, s0 = _rec_single(ocr_rec, img_var)
                        t180, s180 = _rec_single(ocr_rec, cv2.rotate(img_var, cv2.ROTATE_180))
                        if t0:
                            b_cands.append((t0.replace("\u0640", "").strip(), s0, f"{tag_v}_0"))
                        if t180:
                            b_cands.append((t180.replace("\u0640", "").strip(), s180, f"{tag_v}_180"))
                    if b_cands:
                        b_cands.sort(key=lambda x: _arabic_rank(x[0], x[1]), reverse=True)
                        txt, sc, _ = b_cands[0]
                        for t_alt, s_alt, m_alt in b_cands[1:3]:
                            if normalize_arabic(t_alt) != normalize_arabic(txt):
                                alts.append({"text": t_alt, "score": round(s_alt, 4), "source": m_alt})
                txt = txt.replace("\u0640", "").strip()
                nid = f"n{len(nodes) + 1}"
                cx, cy = float(cx_s * inv_seg), float(cy_s * inv_seg)
                x_b, y_b, bw_b, bh_b = cv2.boundingRect(np.round(hull_s.astype(np.float32) * inv_seg).astype(np.int32))
                node = {
                    "id": nid,
                    "kind": "branch_text",
                    "name": txt or "غير واضح",
                    "raw_ocr_name": txt,
                    "name_confidence": round(sc, 4),
                    "alternatives": alts,
                    "cx": round(cx, 1),
                    "cy": round(cy, 1),
                    "bbox": [int(x_b), int(y_b), int(bw_b), int(bh_b)],
                    "cnt_seg": hull_s,
                    "sex": "M",
                    "review_status": "unreviewed",
                    "needs_review": True,  # Always verify rotated kashida branch text with VLM!
                    "uncertainty_reason": "نص مائل على فرع رئيسي",
                }
                nodes.append(node)
                if out_dir:
                    crop_file = f"crops/{nid}.png"
                    cv2.imwrite(str(out_dir / crop_file), crop_color)
                    node["crop_path"] = crop_file
                if use_vlm:
                    # Send crisp black-on-white crop (or color crop) to VLM — color crop shows outline clearly!
                    vlm_queue.append((nid, crop_color))

    # D. Local VLM Verification Pass (Ollama Qwen3-VL-4B, Apache 2.0, strictly localhost)
    vlm_used = False
    vlm_verified_count = 0
    if use_vlm and vlm_queue and is_ollama_model_available(vlm_model):
        vlm_used = True
        # Cap VLM queue to keep CPU processing practical (prioritize branch_text + lowest OCR confidence)
        by_id_tmp = {n["id"]: n for n in nodes}
        vlm_queue.sort(key=lambda item: (0 if by_id_tmp[item[0]]["kind"] == "branch_text" else 1, by_id_tmp[item[0]]["name_confidence"]))
        vlm_results = verify_crops_with_vlm(vlm_queue[:160], model=vlm_model, batch_size=12)
        for nid, vlm_txt in vlm_results.items():
            node = by_id_tmp.get(nid)
            if not node or not vlm_txt:
                continue
            vlm_verified_count += 1
            old_txt = node["raw_ocr_name"]
            if normalize_arabic(vlm_txt) != normalize_arabic(old_txt):
                if old_txt:
                    node["alternatives"].insert(0, {"text": old_txt, "score": node["name_confidence"], "source": "pp_ocrv5"})
                node["name"] = vlm_txt
                node["vlm_name"] = vlm_txt
                node["name_confidence"] = round(max(node["name_confidence"], 0.90), 4)
                node["needs_review"] = True
                node["uncertainty_reason"] = "تم التحقق عبر النموذج البصري (اختلاف عن OCR)"
            else:
                # Both PP-OCRv5 and Qwen3-VL agree -> high confidence!
                node["vlm_name"] = vlm_txt
                node["name_confidence"] = round(max(node["name_confidence"], 0.95), 4)
                node["needs_review"] = False
                node["uncertainty_reason"] = ""

    # Drop any leaf/branch node that STILL has < 2 Arabic letters even after VLM,
    # or stray border blobs below the bottom-most trunk ancestor
    trunk_bottom_y = max((n["cy"] for n in nodes if n["kind"] == "trunk_text"), default=None)
    filtered_nodes = []
    for n in nodes:
        if sum(1 for c in n["name"] if "\u0600" <= c <= "\u06FF") < 2 or n["name"] == "غير واضح":
            continue
        if trunk_bottom_y is not None and n["kind"] == "leaf" and n["cy"] > trunk_bottom_y + 120:
            continue
        filtered_nodes.append(n)
    nodes = filtered_nodes
    # Re-index cleanly n1..nN
    for idx, n in enumerate(nodes, 1):
        n["id"] = f"n{idx}"

    # 3. Geodesic Branch-Following Topology Reconstruction
    # Use higher resolution (up to 2500px) on dense trees (>300 nodes) so adjacent thin twigs stay separated!
    geo_max = 2500.0 if len(nodes) > 300 else 1600.0
    geo_scale = min(0.55 if len(nodes) > 300 else 0.5, geo_max / max(sh, sw))
    gh, gw = max(1, int(sh * geo_scale)), max(1, int(sw * geo_scale))
    tree_small = cv2.resize(tree_mask, (gw, gh), interpolation=cv2.INTER_AREA) > 64
    dist_tr = cv2.distanceTransform(tree_small.astype(np.uint8), cv2.DIST_L2, 5)

    node_owner = np.zeros((gh, gw), dtype=np.int32)
    node_core = np.zeros((gh, gw), dtype=np.int32)
    leaf_dil_sz = 3 if len(nodes) > 300 else 5
    for i, n in enumerate(nodes, 1):
        pts = np.round(n["cnt_seg"].astype(np.float32) * geo_scale).astype(np.int32)
        hull = cv2.convexHull(pts)
        tmp = np.zeros((gh, gw), dtype=np.uint8)
        cv2.drawContours(tmp, [hull], -1, 255, -1)
        node_core[tmp > 0] = i
        if n["kind"] == "branch_text":
            cy_g = min(gh - 1, max(0, int(round(n["cy"] * seg_scale * geo_scale))))
            cx_g = min(gw - 1, max(0, int(round(n["cx"] * seg_scale * geo_scale))))
            loc_r = int(min(max(dist_tr[cy_g, cx_g] * 0.65, 5), 14))
            if dist_tr[cy_g, cx_g] > float(dist_tr.max()) * 0.45:
                loc_r = int(min(max(dist_tr[cy_g, cx_g] * 1.05, 8), 24))
            k_sz = loc_r * 2 + 1
            dil = cv2.dilate(tmp, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_sz, k_sz)), iterations=1)
            dil = cv2.bitwise_and(dil, tree_small.astype(np.uint8) * 255)
            node_owner[(dil > 0) & (node_core == 0)] = i
            node_owner[tmp > 0] = i
        else:
            dil = cv2.dilate(tmp, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (leaf_dil_sz, leaf_dil_sz)), iterations=1)
            dil = cv2.bitwise_and(dil, tree_small.astype(np.uint8) * 255)
            node_owner[(dil > 0) & (node_core == 0)] = i
            node_owner[tmp > 0] = i

    cost_map = np.full((gh, gw), 150.0, dtype=np.float32)
    cost_map[tree_small] = 1.0 / (1.0 + 0.03 * np.minimum(dist_tr[tree_small], 25.0))
    cost_map[node_core > 0] = 0.85 if len(nodes) <= 300 else 1.0

    # Identify Root Node:
    # If a multi-line vertical trunk ancestor stack (>= 3 trunk_text nodes) exists, bottom-most trunk_text is root.
    # Otherwise, pick the large colored/trunk node closest to the main trunk core anchor!
    trunk_list = [(i, n) for i, n in enumerate(nodes, 1) if n["kind"] == "trunk_text"]
    trunk_list.sort(key=lambda pair: pair[1]["cy"], reverse=True)
    if len(trunk_list) >= 3:
        root_idx, root_node = trunk_list[0]
    else:
        lower_half = dist_tr.copy()
        lower_half[: int(gh * 0.55), :] = 0
        max_ty, max_tx = np.unravel_index(int(np.argmax(lower_half)), lower_half.shape)
        # Prefer substantial ancestor nodes near the trunk base
        root_idx, root_node = min(
            enumerate(nodes, 1),
            key=lambda pair: math.hypot(pair[1]["cx"] * seg_scale * geo_scale - max_tx, pair[1]["cy"] * seg_scale * geo_scale - max_ty)
            - (15.0 if (pair[1]["bbox"][2] * pair[1]["bbox"][3]) > 40000 else 0.0),
        )
        trunk_list = []

    ry = min(gh - 1, max(0, int(round(root_node["cy"] * seg_scale * geo_scale))))
    rx = min(gw - 1, max(0, int(round(root_node["cx"] * seg_scale * geo_scale))))
    root_pixel = ry * gw + rx

    graph = _build_grid_graph(cost_map, node_core=node_core if len(nodes) > 300 else None)
    dist_vec, preds = dijkstra(graph, directed=False, indices=root_pixel, return_predecessors=True)
    dist_grid = dist_vec.reshape(gh, gw)

    node_root_dist: dict[int, float] = {}
    node_entry_pix: dict[int, int] = {}
    for i, n in enumerate(nodes, 1):
        ys, xs = np.where(node_core == i)
        if ys.size == 0:
            ys, xs = np.where(node_owner == i)
        if ys.size == 0:
            node_root_dist[i] = float("inf")
            continue
        ds = dist_grid[ys, xs]
        best_k = int(np.argmin(ds))
        node_root_dist[i] = float(ds[best_k])
        node_entry_pix[i] = int(ys[best_k] * gw + xs[best_k])

    # Link trunk stack strictly bottom -> top
    trunk_id_set = {i for i, _ in trunk_list}
    for k, (i, n) in enumerate(trunk_list):
        n["father_id"] = None if k == 0 else trunk_list[k - 1][1]["id"]
        n["relationship_confidence"] = 0.98
        n["relationship_uncertain"] = False
        n["alternative_parents"] = []

    # Trace every other node back along branch network to its FIRST upstream ancestor node
    for i, n in enumerate(nodes, 1):
        if i in trunk_id_set:
            continue
        if i == root_idx:
            n["father_id"] = None
            n["relationship_confidence"] = 0.99
            n["relationship_uncertain"] = False
            n["alternative_parents"] = []
            continue

        cur_pix = node_entry_pix.get(i)
        if cur_pix is None:
            n["father_id"] = None
            n["relationship_confidence"] = 0.1
            n["relationship_uncertain"] = True
            n["alternative_parents"] = []
            n["uncertainty_reason"] = (n["uncertainty_reason"] + " | " if n["uncertainty_reason"] else "") + "عقدة غير متصلة بغصن"
            continue

        father_idx = None
        bg_steps = 0
        seen_near: list[int] = []
        steps = 0
        while cur_pix >= 0 and cur_pix != root_pixel and steps < 6000:
            cur_pix = int(preds[cur_pix])
            if cur_pix < 0:
                break
            py, px = divmod(cur_pix, gw)
            if not tree_small[py, px]:
                bg_steps += 1
            lbl = int(node_owner[py, px])
            if lbl > 0 and lbl != i and node_root_dist.get(lbl, float("inf")) < node_root_dist[i] - 1.0:
                if father_idx is None:
                    father_idx = lbl
                    break
            steps += 1

        if father_idx is None:
            father_idx = trunk_list[-1][0] if trunk_list else root_idx

        # Collect top 2 alternative upstream candidates by proximity for human review
        alt_cands = []
        for j, m in enumerate(nodes, 1):
            if j in (i, father_idx) or node_root_dist.get(j, float("inf")) >= node_root_dist[i]:
                continue
            d_euclid = math.hypot(n["cx"] - m["cx"], n["cy"] - m["cy"])
            if d_euclid < max(W, H) * 0.12:
                alt_cands.append((d_euclid, m["id"], m["name"]))
        alt_cands.sort(key=lambda x: x[0])

        rel_conf = 0.95 if bg_steps == 0 else max(0.35, 0.90 - 0.12 * bg_steps)
        rel_unc = bg_steps >= 2
        n["father_id"] = nodes[father_idx - 1]["id"]
        n["relationship_confidence"] = round(rel_conf, 3)
        n["relationship_uncertain"] = rel_unc
        n["alternative_parents"] = [{"id": aid, "name": aname} for _, aid, aname in alt_cands[:3]]
        if rel_unc:
            n["needs_review"] = True
            n["uncertainty_reason"] = (n["uncertainty_reason"] + " | " if n["uncertainty_reason"] else "") + f"فجوة في اتصال الغصن ({bg_steps} بكسل)"

    # Strip internal numpy contours before JSON serialization
    clean_nodes = []
    for n in nodes:
        d = {k: v for k, v in n.items() if k != "cnt_seg"}
        clean_nodes.append(d)

    compute_full_ancestral_names(clean_nodes, family_surname=family_surname)

    dt_total = time.time() - t_start
    ged_text = export_gedcom(clean_nodes, family_surname=family_surname)
    ged_val = validate_gedcom(ged_text)

    # Save artifacts if output_dir given
    overlay_path = None
    if out_dir:
        vis = img.copy()
        id_map = {n["id"]: n for n in clean_nodes}
        for n in clean_nodes:
            x1, y1 = int(n["cx"]), int(n["cy"])
            col = (0, 165, 255) if n["needs_review"] else (255, 0, 255)
            cv2.circle(vis, (x1, y1), max(5, int(min(W, H) * 0.003)), col, -1)
            fid = n.get("father_id")
            if fid and fid in id_map:
                f = id_map[fid]
                line_col = (0, 80, 255) if n["relationship_uncertain"] else (0, 230, 255)
                cv2.line(vis, (x1, y1), (int(f["cx"]), int(f["cy"])), line_col, max(2, int(min(W, H) * 0.0012)))
        # Save downscaled preview overlay + full JSON + GEDCOM
        max_ov = 2400
        if max(H, W) > max_ov:
            s_ov = max_ov / max(H, W)
            vis = cv2.resize(vis, None, fx=s_ov, fy=s_ov, interpolation=cv2.INTER_AREA)
        overlay_path = str(out_dir / "overlay.jpg")
        cv2.imwrite(overlay_path, vis, [cv2.IMWRITE_JPEG_QUALITY, 88])
        (out_dir / "draft.ged").write_text(ged_text, encoding="utf-8")

    result = {
        "metadata": {
            **art_meta,
            "processing_seconds": round(dt_total, 2),
            "engine_version": "0.2.0-frozen",
            "ocr_model": "PP-OCRv5 Arabic (ONNX Runtime CPU, Apache-2.0)",
            "vlm_used": vlm_used,
            "vlm_model": vlm_model if vlm_used else None,
            "vlm_verified_count": vlm_verified_count,
            "family_surname": family_surname,
            "overlay_path": overlay_path,
            "gedcom_valid": ged_val["valid"],
            "gedcom_validation": ged_val,
        },
        "summary": {
            "total_individuals": len(clean_nodes),
            "total_relationships": sum(1 for n in clean_nodes if n.get("father_id")),
            "needs_review_count": sum(1 for n in clean_nodes if n.get("needs_review")),
            "uncertain_relationships_count": sum(1 for n in clean_nodes if n.get("relationship_uncertain")),
            "roots": [n["id"] for n in clean_nodes if not n.get("father_id")],
        },
        "individuals": clean_nodes,
        "draft_gedcom": ged_text,
    }

    if out_dir:
        (out_dir / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    return result
