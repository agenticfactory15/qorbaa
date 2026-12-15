"""Excel (.xlsx) export for extracted or human-reviewed Arabic family trees."""
from __future__ import annotations

from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill


def export_excel(individuals: list[dict], out_path: Path | str, family_surname: str = "") -> Path:
    wb = Workbook()
    ws = wb.active
    ws.title = "شجرة العائلة"
    ws.views.sheetView[0].rightToLeft = True

    headers = [
        "المعرف",
        "الاسم",
        "الاسم الكامل المستنتج",
        "معرف الأب",
        "اسم الأب",
        "الجنس",
        "قراءة OCR الأصلية",
        "ثقة الاسم",
        "ثقة العلاقة",
        "حالة المراجعة",
        "سبب المراجعة",
    ]
    ws.append(headers)

    header_fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="right", vertical="center")

    by_id = {ind["id"]: ind for ind in individuals}
    for ind in individuals:
        fid = ind.get("father_id")
        father_name = by_id[fid]["name"] if fid and fid in by_id else ""
        ws.append([
            ind.get("id", ""),
            ind.get("name", ""),
            ind.get("full_ancestral_name", ""),
            fid or "",
            father_name,
            ind.get("sex", "M"),
            ind.get("raw_ocr_name", ""),
            ind.get("name_confidence", ""),
            ind.get("relationship_confidence", ""),
            ind.get("review_status", "unreviewed"),
            ind.get("uncertainty_reason", ""),
        ])

    for col in ws.columns:
        max_len = max((len(str(c.value or "")) for c in col), default=10)
        ws.column_dimensions[col[0].column_letter].width = min(max(max_len + 4, 12), 45)

    out_p = Path(out_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out_p)
    return out_p
