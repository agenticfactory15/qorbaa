# Arabic Family Tree Extraction & Verification Tool

A standalone, self-hosted, CPU-friendly tool for converting Arabic patrilineal family tree PDFs and images into structured JSON, GEDCOM 5.5.1, and Excel (`.xlsx`), paired with a lightweight local visual verification and reference-comparison web application.

## 1. Architecture & Technology Selection

The production candidate engine (`v0.2.0-frozen`) intentionally avoids heavy GPU-dependent Vision-Language Models (VLMs) and relies exclusively on lightweight, commercially usable open-source components:

| Component | Package / Model | Size / RAM | License | Role |
|---|---|---|---|---|
| PDF & Artwork Loader | `PyMuPDF` (`pymupdf`) | ~60 MB | AGPL-3.0 (note: replaceable with `pdfium`/`pypdfium2` Apache-2.0 for closed commercial deployment) | Lossless embedded raster extraction or high-res vector composite rendering |
| Arabic OCR | `RapidOCR` + **PP-OCRv5 Arabic Mobile ONNX** (`ch_PP-OCRv5_det_mobile.onnx`, `arabic_PP-OCRv5_rec_mobile.onnx`) | **12.2 MB total** / <300 MB RAM | **Apache-2.0** | Batched CPU ONNX text detection & Arabic recognition |
| 3-Layer Separation & Graph | `OpenCV`, `NumPy`, `SciPy` (`csgraph.dijkstra`) | Standard CPU libs | Apache-2.0 / BSD-3 | Adaptive Background/Branch/Node separation, flat-vs-glossy text extraction, anti-leaf-hopping geodesic branch topology |
| Local Verification UI | `FastAPI` + `Uvicorn` + vanilla RTL HTML/SVG | Lightweight | MIT / BSD | Visual inspection, crop expansion, name & relationship verification, cycle prevention, GEDCOM/Excel export, reference comparison |
| Optional Local VLM (Evaluated & Disabled by Default) | `Ollama` + `Qwen3-VL-4B` / `Qwen2.5-VL-3B` | 3.2–3.3 GB / 5–6 GB RAM | MIT / Apache-2.0 | Benchmarked on CPU; **not recommended for Qorbaa server hosting** (51–71s per 8-crop batch on CPU; weak on small crops) |

### Server Hosting Verdict for Qorbaa
- **Recommended for Qorbaa server:** Pure **PP-OCRv5 Arabic ONNX (`v0.2.0-frozen`)** — only **12.2 MB** model weights, **<300 MB RAM**, zero GPU required, runs inside a standard Linux CPU container.
- **Not recommended for Qorbaa server:** Local VLMs (`Qwen2.5-VL-3B`, `Qwen3-VL-4B`) require 3–6 GB RAM, an Ollama/llama.cpp runtime, and take minutes per poster on CPU with lower reliability on small leaf crops.

## 2. Reproducible Installation & Run Instructions

```powershell
# 1. Create virtual environment (Python 3.12)
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe pymupdf pillow numpy opencv-python-headless scipy scikit-image openpyxl pytest fastapi uvicorn python-multipart rapidocr onnxruntime

# 2. Run automated regression tests
.venv\Scripts\python.exe -m pytest tests -v

# 3. Run standalone CLI extraction (and optional post-extraction reference benchmark)
.venv\Scripts\python.exe scripts\run_benchmark.py "c:\qorbaa\m.pdf" --out-dir outputs\m_frozen --ref-ged "c:\qorbaa\m.ged" --surname "المسيطير" --no-vlm

# 4. Launch the lightweight local verification & comparison web app
.venv\Scripts\python.exe -m uvicorn src.arabic_tree.webapp:app --host 127.0.0.1 --port 8085
# Open http://127.0.0.1:8085 in your browser
```

## 3. Programmatic Entrypoint

```python
from arabic_tree.engine import extract_family_tree

result = extract_family_tree(
    input_path="path/to/tree.pdf",
    output_dir="outputs/my_run",
    use_vlm=False,
    family_surname="المسيطير",
)
# result contains: metadata, summary, individuals (with bbox, crop_path, raw_ocr_name, alternatives,
# father_id, alternative_parents, full_ancestral_name, uncertainty_reason), and draft_gedcom (valid GEDCOM 5.5.1).
```

## 4. Privacy & Data Isolation
- All private family PDFs, GEDCOMs, crops, and outputs (`data/`, `outputs/`, `*.pdf`, `*.ged`, `*.xlsx`) are excluded via `.gitignore`.
- The extraction engine (`src/arabic_tree/engine.py`) never reads or references any `.ged` file.
- Zero data is sent to external APIs or cloud services.
