"""GEDCOM 5.5.1 parser, writer, and structural validator."""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from .arabic_utils import clean_arabic_display, strip_family_surname


@dataclass
class GedcomPerson:
    id: str
    full_name: str
    given_name: str
    surname: str = ""
    sex: str = "M"
    father_id: str | None = None
    mother_id: str | None = None
    children_ids: list[str] = field(default_factory=list)


@dataclass
class GedcomTree:
    persons: dict[str, GedcomPerson]
    edges: list[tuple[str, str]]  # (father_id, child_id)
    roots: list[str]
    inferred_surname: str = ""


def parse_gedcom_file(path: Path | str) -> GedcomTree:
    text = Path(path).read_text(encoding="utf-8-sig", errors="replace")
    return parse_gedcom_text(text)


def parse_gedcom_text(text: str) -> GedcomTree:
    lines = [l.rstrip("\r\n") for l in text.splitlines() if l.strip()]
    raw_indis: dict[str, dict] = {}
    raw_fams: dict[str, dict] = {}
    cur_type = None
    cur_id = None

    for line in lines:
        m = re.match(r"^(\d+)\s+(?:(@[^@]+@)\s+)?([A-Z0-9_]+)(?:\s+(.*))?$", line)
        if not m:
            continue
        level = int(m.group(1))
        xref = m.group(2)
        tag = m.group(3)
        val = (m.group(4) or "").strip()

        if level == 0:
            if tag == "INDI" and xref:
                cur_type = "INDI"
                cur_id = xref
                raw_indis[xref] = {"name": "", "givn": "", "surn": "", "sex": "M"}
            elif tag == "FAM" and xref:
                cur_type = "FAM"
                cur_id = xref
                raw_fams[xref] = {"husb": None, "wife": None, "chil": []}
            else:
                cur_type = None
                cur_id = None
        elif cur_type == "INDI" and cur_id:
            if level == 1 and tag == "NAME":
                raw_indis[cur_id]["name"] = val
            elif level == 2 and tag == "GIVN":
                raw_indis[cur_id]["givn"] = val
            elif level == 2 and tag == "SURN":
                raw_indis[cur_id]["surn"] = val
            elif level == 1 and tag == "SEX":
                raw_indis[cur_id]["sex"] = val or "M"
        elif cur_type == "FAM" and cur_id:
            if level == 1 and tag == "HUSB":
                raw_fams[cur_id]["husb"] = val
            elif level == 1 and tag == "WIFE":
                raw_fams[cur_id]["wife"] = val
            elif level == 1 and tag == "CHIL":
                raw_fams[cur_id]["chil"].append(val)

    # Infer common family surname if SURN tags or /Surname/ slashes exist
    surname_counts: Counter[str] = Counter()
    for info in raw_indis.values():
        s = info["surn"].strip()
        if not s:
            sm = re.search(r"/([^/]+)/", info["name"])
            if sm:
                s = sm.group(1).strip()
        if s:
            surname_counts[s] += 1

    inferred_surname = surname_counts.most_common(1)[0][0] if surname_counts else ""

    persons: dict[str, GedcomPerson] = {}
    for iid, info in raw_indis.items():
        full = clean_arabic_display(info["name"].replace("/", ""))
        surn = clean_arabic_display(info["surn"])
        if not surn:
            sm = re.search(r"/([^/]+)/", info["name"])
            if sm:
                surn = clean_arabic_display(sm.group(1))
        givn = clean_arabic_display(info["givn"])
        if not givn:
            givn = strip_family_surname(full, surn or inferred_surname)
        persons[iid] = GedcomPerson(
            id=iid,
            full_name=full,
            given_name=givn,
            surname=surn or inferred_surname,
            sex=info["sex"] or "M",
        )

    edges: list[tuple[str, str]] = []
    seen_edges: set[tuple[str, str]] = set()
    for fam in raw_fams.values():
        father = fam["husb"]
        mother = fam["wife"]
        for child in fam["chil"]:
            if child not in persons:
                continue
            if father and father in persons:
                persons[child].father_id = father
                if (father, child) not in seen_edges:
                    seen_edges.add((father, child))
                    edges.append((father, child))
                    persons[father].children_ids.append(child)
            if mother and mother in persons:
                persons[child].mother_id = mother

    roots = [pid for pid, p in persons.items() if p.father_id is None]
    return GedcomTree(persons=persons, edges=edges, roots=roots, inferred_surname=inferred_surname)


def export_gedcom(
    individuals: list[dict],
    family_surname: str = "",
    source_name: str = "ArabicTreeExtractor",
) -> str:
    """Export structured individuals list to valid UTF-8 GEDCOM 5.5.1."""
    lines = [
        "0 HEAD",
        "1 SOUR " + source_name,
        "2 VERS 0.1.0",
        "1 GEDC",
        "2 VERS 5.5.1",
        "2 FORM LINEAGE-LINKED",
        "1 CHAR UTF-8",
    ]

    # Map internal IDs to clean @I1@, @I2@, ...
    id_to_xref: dict[str, str] = {}
    for idx, ind in enumerate(individuals, 1):
        id_to_xref[ind["id"]] = f"@I{idx}@"

    # Group children by father_id -> create @F1@, @F2@, ...
    children_by_father: dict[str, list[str]] = defaultdict(list)
    for ind in individuals:
        fid = ind.get("father_id")
        if fid and fid in id_to_xref and fid != ind["id"]:
            children_by_father[fid].append(ind["id"])

    father_to_fam_xref: dict[str, str] = {}
    fam_records: list[tuple[str, str, list[str]]] = []
    for fidx, (fid, cids) in enumerate(children_by_father.items(), 1):
        fxref = f"@F{fidx}@"
        father_to_fam_xref[fid] = fxref
        fam_records.append((fxref, fid, cids))

    # Write INDI records
    for ind in individuals:
        xref = id_to_xref[ind["id"]]
        givn = clean_arabic_display(ind.get("name") or ind.get("raw_ocr_name") or "غير معروف")
        surn = clean_arabic_display(ind.get("surname") or family_surname)
        sex = ind.get("sex", "M")
        if sex not in ("M", "F", "U"):
            sex = "M"

        lines.append(f"0 {xref} INDI")
        if surn:
            lines.append(f"1 NAME {givn} /{surn}/")
            lines.append(f"2 GIVN {givn}")
            lines.append(f"2 SURN {surn}")
        else:
            lines.append(f"1 NAME {givn}")
            lines.append(f"2 GIVN {givn}")
        lines.append(f"1 SEX {sex}")

        fid = ind.get("father_id")
        if fid and fid in father_to_fam_xref:
            lines.append(f"1 FAMC {father_to_fam_xref[fid]}")
        if ind["id"] in father_to_fam_xref:
            lines.append(f"1 FAMS {father_to_fam_xref[ind['id']]}")

    # Write FAM records
    for fxref, fid, cids in fam_records:
        lines.append(f"0 {fxref} FAM")
        lines.append(f"1 HUSB {id_to_xref[fid]}")
        for cid in cids:
            lines.append(f"1 CHIL {id_to_xref[cid]}")

    lines.append("0 TRLR")
    return "\n".join(lines) + "\n"


def validate_gedcom(text: str) -> dict:
    """Validate GEDCOM 5.5.1 structural integrity (syntax, xrefs, acyclicity, UTF-8)."""
    errors: list[str] = []
    lines = [l.rstrip("\r\n") for l in text.splitlines() if l.strip()]
    if not lines or not lines[0].startswith("0 HEAD"):
        errors.append("Missing 0 HEAD")
    if not lines or lines[-1].strip() != "0 TRLR":
        errors.append("Missing 0 TRLR")

    indis: set[str] = set()
    fams: set[str] = set()
    referenced_indis: set[str] = set()
    referenced_fams: set[str] = set()
    parent_of: dict[str, str] = {}
    cur_fam_husb: str | None = None
    cur_type: str | None = None

    for lineno, line in enumerate(lines, 1):
        m = re.match(r"^(\d+)\s+(?:(@[^@]+@)\s+)?([A-Z0-9_]+)(?:\s+(.*))?$", line)
        if not m:
            errors.append(f"Line {lineno}: invalid GEDCOM syntax: {line[:60]}")
            continue
        level = int(m.group(1))
        xref = m.group(2)
        tag = m.group(3)
        val = (m.group(4) or "").strip()

        if level == 0:
            cur_fam_husb = None
            if tag == "INDI":
                cur_type = "INDI"
                if not xref:
                    errors.append(f"Line {lineno}: INDI missing xref")
                elif xref in indis:
                    errors.append(f"Line {lineno}: duplicate INDI xref {xref}")
                else:
                    indis.add(xref)
            elif tag == "FAM":
                cur_type = "FAM"
                if not xref:
                    errors.append(f"Line {lineno}: FAM missing xref")
                elif xref in fams:
                    errors.append(f"Line {lineno}: duplicate FAM xref {xref}")
                else:
                    fams.add(xref)
            else:
                cur_type = tag
        elif cur_type == "INDI":
            if tag in ("FAMC", "FAMS"):
                referenced_fams.add(val)
        elif cur_type == "FAM":
            if tag in ("HUSB", "WIFE"):
                referenced_indis.add(val)
                if tag == "HUSB":
                    cur_fam_husb = val
            elif tag == "CHIL":
                referenced_indis.add(val)
                if cur_fam_husb:
                    if val == cur_fam_husb:
                        errors.append(f"Line {lineno}: self-parenting on {val}")
                    parent_of[val] = cur_fam_husb

    missing_indis = referenced_indis - indis
    missing_fams = referenced_fams - fams
    if missing_indis:
        errors.append(f"Dangling INDI references: {sorted(missing_indis)[:10]}")
    if missing_fams:
        errors.append(f"Dangling FAM references: {sorted(missing_fams)[:10]}")

    # Check acyclicity
    for node in indis:
        seen = set()
        cur = node
        while cur in parent_of:
            if cur in seen:
                errors.append(f"Ancestry cycle detected involving {cur}")
                break
            seen.add(cur)
            cur = parent_of[cur]

    return {
        "valid": len(errors) == 0,
        "individual_count": len(indis),
        "family_count": len(fams),
        "error_count": len(errors),
        "errors": errors[:25],
    }
