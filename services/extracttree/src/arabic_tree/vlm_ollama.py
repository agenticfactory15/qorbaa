"""Local offline Ollama VLM verifier (Qwen2.5-VL-3B, Apache-2.0) using batched numbered contact sheets.
Never sends data to any external network; strictly localhost 127.0.0.1:11434.
"""
from __future__ import annotations

import base64
import re

import cv2
import numpy as np
import requests

from .arabic_utils import clean_arabic_display

OLLAMA_URL = "http://127.0.0.1:11434"
DEFAULT_VLM_MODEL = "qwen2.5vl:3b"


def is_ollama_model_available(model: str = DEFAULT_VLM_MODEL, timeout: float = 2.0) -> bool:
    try:
        r = requests.get(f"{OLLAMA_URL}/api/tags", timeout=timeout)
        if r.status_code != 200:
            return False
        models = [m.get("name", "") for m in r.json().get("models", [])]
        return any(m == model or m.startswith(model + ":") for m in models)
    except Exception:
        return False


def _make_contact_sheet(crops: list[tuple[str, np.ndarray]], cols: int = 4) -> np.ndarray:
    """Build a compact numbered contact sheet (~720px wide) for fast CPU VLM vision encoding."""
    cell_w, cell_h = 180, 90
    header_h = 22
    rows = (len(crops) + cols - 1) // cols
    canvas = np.full((rows * (cell_h + header_h), cols * cell_w, 3), 245, dtype=np.uint8)

    for idx, (_, crop) in enumerate(crops):
        r, c = divmod(idx, cols)
        y0 = r * (cell_h + header_h)
        x0 = c * cell_w
        cv2.rectangle(canvas, (x0, y0), (x0 + cell_w - 1, y0 + cell_h + header_h - 1), (180, 180, 180), 1)
        cv2.rectangle(canvas, (x0 + 1, y0 + 1), (x0 + cell_w - 2, y0 + header_h - 1), (225, 232, 240), -1)
        cv2.putText(canvas, f"#{idx + 1}", (x0 + 6, y0 + 16), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (20, 20, 180), 2, cv2.LINE_AA)

        if crop is not None and crop.size > 0:
            ch, cw = crop.shape[:2]
            scale = min((cell_w - 12) / max(cw, 1), (cell_h - 10) / max(ch, 1), 2.5)
            nw, nh = max(int(cw * scale), 1), max(int(ch * scale), 1)
            resized = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_CUBIC if scale > 1 else cv2.INTER_AREA)
            if resized.ndim == 2:
                resized = cv2.cvtColor(resized, cv2.COLOR_GRAY2BGR)
            oy = y0 + header_h + (cell_h - nh) // 2
            ox = x0 + (cell_w - nw) // 2
            canvas[oy:oy + nh, ox:ox + nw] = resized

    return canvas


def verify_crops_with_vlm(
    items: list[tuple[str, np.ndarray]],
    model: str = DEFAULT_VLM_MODEL,
    batch_size: int = 8,
    timeout: float = 120.0,
) -> dict[str, str]:
    """Read Arabic names from (node_id, bgr_crop) pairs using local Ollama VLM in batched grids."""
    if not items or not is_ollama_model_available(model):
        return {}

    results: dict[str, str] = {}
    for start in range(0, len(items), batch_size):
        batch = items[start:start + batch_size]
        sheet = _make_contact_sheet(batch, cols=4)
        ok, buf = cv2.imencode(".jpg", sheet, [cv2.IMWRITE_JPEG_QUALITY, 92])
        if not ok:
            continue
        b64 = base64.b64encode(buf.tobytes()).decode("ascii")

        n = len(batch)
        prompt = (
            f"Read the exact Arabic personal name in each numbered box (#1 to #{n}).\n"
            "Reply ONLY with numbered lines in this exact format:\n"
            "1: <Arabic name>\n"
            "2: <Arabic name>\n"
            "Rules: If stacked like الله over عبد, write عبد الله. If unreadable or blank, write EMPTY. No explanations."
        )

        try:
            resp = requests.post(
                f"{OLLAMA_URL}/api/chat",
                json={
                    "model": model,
                    "messages": [{"role": "user", "content": prompt, "images": [b64]}],
                    "stream": False,
                    "options": {"temperature": 0.0, "num_predict": 220},
                },
                timeout=timeout,
            )
            if resp.status_code != 200:
                continue
            content = resp.json().get("message", {}).get("content", "").strip()
            for line in content.splitlines():
                m = re.match(r"^\s*#?(\d+)\s*[:\-\.\)]\s*(.+?)\s*$", line)
                if not m:
                    continue
                idx = int(m.group(1))
                val = m.group(2).strip().strip('"\'.,')
                if 1 <= idx <= n and val.upper() != "EMPTY":
                    cleaned = clean_arabic_display(val).replace("\u0640", "")
                    if sum(1 for c in cleaned if "\u0600" <= c <= "\u06FF") >= 2:
                        results[batch[idx - 1][0]] = cleaned
        except Exception:
            continue

    return results
