"""Anchor-guided tree building using user-provided root, optional root ancestors, and direct root children (branches).
Matches user anchors against extracted V11 nodes, repairs root/trunk/branch links & garbled OCR names,
and produces a transparent report of everything matched AND everything NOT matched.
"""
from __future__ import annotations

import math
import re
import unicodedata
from typing import Any

import numpy as np
from scipy.optimize import linear_sum_assignment

from decisions import graph, key, priority


def _norm(s: str) -> str:
    if not s:
        return ""
    s = unicodedata.normalize("NFKC", s)
    s = s.translate(str.maketrans("أإآٱىة", "اااايه"))
    s = re.sub(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]", "", s)
    s = re.sub(r"\bعبد\s+ال", "عبدال", s)
    return "".join(c for c in s if c.isalpha())


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i]
        for j, cb in enumerate(b, 1):
            curr.append(min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + (0 if ca == cb else 1)))
        prev = curr
    return prev[-1]


def _sim(a: str, b: str) -> float:
    na, nb = _norm(a), _norm(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    return max(0.0, 1.0 - _levenshtein(na, nb) / max(len(na), len(nb)))


def _best_node_name_sim(row: dict[str, Any], target_name: str) -> tuple[float, str]:
    """Compare target_name against row's name, alternatives, suggestions, and readings11."""
    cands = [row.get("name", "")]
    cands.extend(row.get("alternatives", []) or [])
    cands.extend(row.get("suggestions", []) or [])
    for item in (row.get("readings11", []) or []):
        if len(item) >= 3 and isinstance(item[2], str):
            cands.append(item[2])
    best_s, best_src = 0.0, ""
    for c in cands:
        if not isinstance(c, str) or not c.strip():
            continue
        sc = _sim(c, target_name)
        if sc > best_s:
            best_s, best_src = sc, c
    return best_s, best_src


def _would_cycle(rows: list[dict], child_idx: int, new_parent_idx: int | None) -> bool:
    if new_parent_idx is None:
        return False
    if new_parent_idx == child_idx:
        return True
    cur = new_parent_idx
    seen = {child_idx}
    while cur is not None:
        if cur in seen:
            return True
        seen.add(cur)
        cur = rows[cur].get("parent")
    return False


def parse_name_list(raw: str | list[str] | None) -> list[str]:
    if not raw:
        return []
    if isinstance(raw, list):
        return [x.strip() for x in raw if isinstance(x, str) and x.strip()]
    parts = re.split(r"[\n,،;؛]+", raw)
    return [p.strip() for p in parts if p.strip()]


def apply_user_anchors(
    tree: dict[str, Any],
    root_name: str = "",
    root_ancestors: list[str] | str | None = None,
    root_children: list[str] | str | None = None,
) -> dict[str, Any]:
    """Match user-specified root, optional root ancestors (father -> grandfather -> ...), and direct root children
    against the extracted V11 tree, repair anchor links & names, and return a detailed matched/unmatched report.
    """
    root_name = (root_name or "").strip()
    ancestors_in = parse_name_list(root_ancestors)
    children_in = parse_name_list(root_children)

    rows = tree["rows"]
    ch_map, sizes = graph(tree)
    max_aff = max(sizes) if sizes else 1

    report: dict[str, Any] = {
        "input": {
            "root_name": root_name,
            "root_ancestors": ancestors_in,
            "root_children": children_in,
        },
        "matched": {
            "root": None,
            "ancestors": [],
            "children": [],
        },
        "unmatched": {
            "root": None,
            "ancestors": [],
            "expected_children": [],
            "extra_root_children": [],
            "disconnected_nodes": [],
            "low_confidence_nodes": [],
        },
        "repairs": [],
    }

    if not root_name and not ancestors_in and not children_in:
        return report

    active_ids = [i for i, r in enumerate(rows) if not r.get("excluded")]
    used_ids: set[int] = set()

    # 1. LOCATE THE USER'S ROOT NODE
    root_idx: int | None = None
    if root_name:
        best_score = -1.0
        best_id = None
        for i in active_ids:
            r = rows[i]
            sim_val, _ = _best_node_name_sim(r, root_name)
            # Strong structural prior: root has high descendant impact & is a trunk/badge/limb/script/line node
            aff_ratio = sizes[i] / max(max_aff, 1)
            kind_bonus = 0.25 if r.get("kind") in ("badge", "limb", "script", "line") else 0.0
            is_cur_root = 0.15 if i == tree.get("root") else 0.0
            # Require either decent name similarity OR structural trunk-root with very high impact (>= 55% of tree)
            if sim_val < 0.45 and not (aff_ratio >= 0.55 and r.get("kind") in ("script", "badge", "limb", "line")):
                continue
            # If user provided ancestors, prefer a node that has ancestors below it (i.e. not necessarily the very bottom of trunk)
            has_parent_bonus = 0.10 if (ancestors_in and r.get("parent") is not None) else 0.0
            # Prefer nodes whose children count is closer to expected root_children count
            child_bonus = 0.0
            if children_in:
                actual_k = len([c for c in ch_map[i] if not rows[c].get("excluded")])
                if actual_k >= 2:
                    child_bonus = 0.18 * (1.0 - min(abs(actual_k - len(children_in)), 6) / 6.0)
            score = 0.55 * sim_val + 0.30 * aff_ratio + kind_bonus + is_cur_root + has_parent_bonus + child_bonus
            if score > best_score:
                best_score = score
                best_id = i

        if best_id is not None and best_score >= 0.45:
            root_idx = best_id
            used_ids.add(root_idx)
            r = rows[root_idx]
            old_name = r.get("name", "")
            if _norm(old_name) != _norm(root_name):
                r.setdefault("priorAnchor", old_name)
                r["name"] = root_name
                r["score"] = max(r.get("score", 0.0), 0.96)
                report["repairs"].append(f"تحديث اسم الجذر ({root_idx + 1}): '{old_name}' ← '{root_name}'")
            r["anchorRole"] = "root"
            r["anchorMatched"] = True
            r["approved"] = True
            report["matched"]["root"] = {
                "id": root_idx,
                "expected": root_name,
                "previous_ocr": old_name,
                "affected": sizes[root_idx],
                "bbox": r.get("bbox"),
            }
        else:
            report["unmatched"]["root"] = {
                "expected": root_name,
                "reason": "لم يتم العثور على عقدة مطابقة لاسم الجذر في الصورة",
            }
            # Fallback to tree's existing root only for checking disconnected nodes
            root_idx = tree.get("root")
    else:
        root_idx = tree.get("root")

    # 2. MATCH & CHAIN OPTIONAL ROOT ANCESTORS (ordered: father, grandfather, great-grandfather...)
    top_chain_idx = root_idx
    if root_idx is not None and ancestors_in:
        # Walk existing parent chain below root_idx first
        existing_anc_chain: list[int] = []
        cur = rows[root_idx].get("parent")
        seen = {root_idx}
        while cur is not None and cur not in seen:
            seen.add(cur)
            if not rows[cur].get("excluded"):
                existing_anc_chain.append(cur)
            cur = rows[cur].get("parent")

        # Also gather any other trunk-type nodes (line/script/badge) near root's x-axis
        rx = (rows[root_idx]["bbox"][0] + rows[root_idx]["bbox"][2]) / 2.0
        W = tree.get("width", 2000)
        extra_trunk = [
            i
            for i in active_ids
            if i not in used_ids
            and i not in existing_anc_chain
            and rows[i].get("kind") in ("line", "script", "badge")
            and abs((rows[i]["bbox"][0] + rows[i]["bbox"][2]) / 2.0 - rx) < W * 0.12
        ]
        cand_ancs = existing_anc_chain + extra_trunk

        prev_node_idx = root_idx
        for step, anc_name in enumerate(ancestors_in):
            matched_anc = None
            # First check the exact positional ancestor in existing_anc_chain
            if step < len(existing_anc_chain):
                pos_id = existing_anc_chain[step]
                if pos_id not in used_ids:
                    sim_pos, _ = _best_node_name_sim(rows[pos_id], anc_name)
                    # Accept if name matches OR if it's a calligraphic script/low-conf trunk node in exact position!
                    if sim_pos >= 0.45 or rows[pos_id].get("kind") == "script" or rows[pos_id].get("score", 1.0) < 0.78:
                        matched_anc = pos_id

            # Otherwise search remaining trunk candidates by best name similarity
            if matched_anc is None:
                best_a_sc, best_a_id = 0.0, None
                for cid in cand_ancs:
                    if cid in used_ids:
                        continue
                    sc, _ = _best_node_name_sim(rows[cid], anc_name)
                    if sc > best_a_sc:
                        best_a_sc, best_a_id = sc, cid
                if best_a_id is not None and best_a_sc >= 0.55:
                    matched_anc = best_a_id

            if matched_anc is not None:
                used_ids.add(matched_anc)
                ar = rows[matched_anc]
                old_n = ar.get("name", "")
                if _norm(old_n) != _norm(anc_name):
                    ar.setdefault("priorAnchor", old_n)
                    ar["name"] = anc_name
                    ar["score"] = max(ar.get("score", 0.0), 0.96)
                    report["repairs"].append(f"تحديث اسم أب الجذر #{step + 1} ({matched_anc + 1}): '{old_n}' ← '{anc_name}'")
                # Ensure prev_node_idx -> matched_anc link
                if rows[prev_node_idx].get("parent") != matched_anc and not _would_cycle(rows, prev_node_idx, matched_anc):
                    rows[prev_node_idx]["parent"] = matched_anc
                    report["repairs"].append(f"ربط {rows[prev_node_idx]['name']} بالأب {anc_name}")
                ar["anchorRole"] = f"ancestor_{step + 1}"
                ar["anchorMatched"] = True
                ar["approved"] = True
                report["matched"]["ancestors"].append({
                    "order": step + 1,
                    "id": matched_anc,
                    "expected": anc_name,
                    "previous_ocr": old_n,
                    "bbox": ar.get("bbox"),
                })
                prev_node_idx = matched_anc
                top_chain_idx = matched_anc
            else:
                report["unmatched"]["ancestors"].append({
                    "order": step + 1,
                    "expected": anc_name,
                    "reason": "لم يُعثر على عقدة مطابقة لهذا الجد على الجذع في الصورة",
                })

        # Set highest matched ancestor as tree root
        if top_chain_idx is not None:
            tree["root"] = top_chain_idx

    # 3. MATCH & ANCHOR DIRECT CHILDREN (MAIN BRANCHES) UNDER THE ROOT
    if root_idx is not None and children_in:
        ch_map, sizes = graph(tree)
        # Candidate pool for direct children of root:
        # (a) Current direct children of root_idx
        direct_kids = [c for c in ch_map[root_idx] if not rows[c].get("excluded") and c not in used_ids]
        # (b) Sibling branches attached to root's parent (e.g., آل الجرو on نهار or علي on سالم!)
        root_parent = rows[root_idx].get("parent")
        bypass_cands = []
        if root_parent is not None:
            for c in ch_map[root_parent]:
                if c != root_idx and c not in used_ids and not rows[c].get("excluded"):
                    if rows[c].get("kind") in ("limb", "badge", "plaque", "paint", "round") or sizes[c] >= 2:
                        bypass_cands.append(c)
        # (c) Any non-ancestor node matching an expected child name strongly OR major branch near root
        rx = (rows[root_idx]["bbox"][0] + rows[root_idx]["bbox"][2]) / 2.0
        ry = (rows[root_idx]["bbox"][1] + rows[root_idx]["bbox"][3]) / 2.0
        W, H = tree.get("width", 2000), tree.get("height", 2000)
        anc_set = set()
        cur_a = rows[root_idx].get("parent")
        while cur_a is not None and cur_a not in anc_set:
            anc_set.add(cur_a)
            cur_a = rows[cur_a].get("parent")

        near_major = []
        for i in active_ids:
            if i in used_ids or i in direct_kids or i in bypass_cands or i in anc_set:
                continue
            bx = (rows[i]["bbox"][0] + rows[i]["bbox"][2]) / 2.0
            by = (rows[i]["bbox"][1] + rows[i]["bbox"][3]) / 2.0
            dist_norm = math.hypot((bx - rx) / max(1, W), (by - ry) / max(1, H))
            best_sim = max(_best_node_name_sim(rows[i], cn)[0] for cn in children_in)
            if best_sim >= 0.72 and dist_norm <= 0.45:
                near_major.append(i)
            elif rows[i].get("kind") in ("limb", "badge", "plaque", "round") and sizes[i] >= 5 and dist_norm <= 0.35:
                near_major.append(i)
        cand_kids = list(dict.fromkeys(direct_kids + bypass_cands + near_major))

        # Optimal 1-to-1 matching between expected children_in and cand_kids
        n_exp, n_cand = len(children_in), len(cand_kids)
        matched_exp_idx: dict[int, int] = {}
        matched_cand_ids: set[int] = set()

        if n_exp > 0 and n_cand > 0:
            cost = np.full((n_exp, n_cand), 10.0, dtype=np.float64)
            for ei, cname in enumerate(children_in):
                for ci, cid in enumerate(cand_kids):
                    r = rows[cid]
                    sim_v, _ = _best_node_name_sim(r, cname)
                    is_direct = 0.22 if cid in direct_kids else (0.14 if cid in bypass_cands else 0.0)
                    kind_b = 0.08 if r.get("kind") in ("limb", "badge", "plaque", "round") else 0.0
                    # Strong name match dominates so an exact branch badge (e.g. آل الجرو) always wins!
                    if sim_v >= 0.45:
                        cost[ei, ci] = 1.0 - (0.85 * sim_v + is_direct + kind_b)
                    elif (cid in direct_kids or cid in bypass_cands) and r.get("score", 1.0) < 0.72 and sizes[cid] >= 3:
                        cost[ei, ci] = 0.72 - 0.15 * min(1.0, sizes[cid] / 25.0) - 0.25 * sim_v

            ri, ci_arr = linear_sum_assignment(cost)
            for ei, ci in zip(ri, ci_arr):
                if cost[ei, ci] < 0.85:
                    cid = cand_kids[ci]
                    matched_exp_idx[ei] = cid
                    matched_cand_ids.add(cid)

        for ei, cname in enumerate(children_in):
            if ei in matched_exp_idx:
                cid = matched_exp_idx[ei]
                used_ids.add(cid)
                cr = rows[cid]
                old_n = cr.get("name", "")
                old_p = cr.get("parent")
                repaired_items = []
                if _norm(old_n) != _norm(cname):
                    cr.setdefault("priorAnchor", old_n)
                    cr["name"] = cname
                    cr["score"] = max(cr.get("score", 0.0), 0.95)
                    repaired_items.append(f"الاسم: '{old_n}' ← '{cname}'")
                if old_p != root_idx and not _would_cycle(rows, cid, root_idx):
                    cr["parent"] = root_idx
                    cr["stop"] = ""
                    old_p_name = rows[old_p]["name"] if old_p is not None else "منفصل"
                    repaired_items.append(f"الأب: '{old_p_name}' ← '{rows[root_idx]['name']}'")
                if repaired_items:
                    report["repairs"].append(f"فرع الجذر ({cid + 1} - {cname}): " + " | ".join(repaired_items))
                cr["anchorRole"] = "branch"
                cr["anchorMatched"] = True
                cr["approved"] = True
                report["matched"]["children"].append({
                    "id": cid,
                    "expected": cname,
                    "previous_ocr": old_n,
                    "previous_parent": old_p,
                    "affected": sizes[cid],
                    "bbox": cr.get("bbox"),
                })
            else:
                report["unmatched"]["expected_children"].append({
                    "expected": cname,
                    "reason": "لم يُعثر على فرع مطابق لهذا الابن تحت الجذر في الصورة",
                })

        # Auto-exclude pure empty decorative shapes under locked root (score==0, no text, no children)
        # and report any real EXTRA direct children under root_idx that were NOT in user's expected list.
        ch_map2, sizes2 = graph(tree)
        for cid in ch_map2[root_idx]:
            if cid not in matched_cand_ids and not rows[cid].get("excluded"):
                if not _norm(rows[cid].get("name", "")) and float(rows[cid].get("score", 0.0)) == 0.0 and sizes2[cid] == 1:
                    rows[cid]["excluded"] = True
                    rows[cid]["autoExcludedReason"] = "عنصر زخرفي فارغ تحت الجذر"
                    report.setdefault("auto_excluded_artifacts", 0)
                    report["auto_excluded_artifacts"] += 1
                    continue
                report["unmatched"]["extra_root_children"].append({
                    "id": cid,
                    "name": rows[cid].get("name", ""),
                    "kind": rows[cid].get("kind", ""),
                    "affected": sizes2[cid],
                    "bbox": rows[cid].get("bbox"),
                    "reason": "فرع/عقدة مرتبطة بالجذر في الصورة لكنها لم تُذكر في قائمة أبناء الجذر",
                })

    # 3b. STRICTLY ENFORCE USER'S CHOSEN ROOT (detach anything above the user's root/top ancestor)
    if root_idx is not None:
        strict_top = top_chain_idx if (ancestors_in and top_chain_idx is not None) else root_idx
        if rows[strict_top].get("parent") is not None:
            old_top_p = rows[strict_top]["parent"]
            rows[strict_top]["parent"] = None
            report["repairs"].append(
                f"تثبيت «{rows[strict_top]['name']}» كجذر أعلى للشجرة وفق تحديدك (فُصل عن '{rows[old_top_p].get('name') or old_top_p}')"
            )
        tree["root"] = strict_top

    # 4. AUTO-IGNORE UNREADABLE NON-NAME SHAPES (no readable Arabic text & no readable descendants)
    # Per owner feedback: if OCR cannot read a name on a terminal shape, it is not a person — exclude it cleanly!
    ch_pre, _ = graph(tree)
    top_root = tree.get("root")
    report.setdefault("auto_excluded_artifacts", 0)

    def _is_readable(nid: int) -> bool:
        r = rows[nid]
        if r.get("anchorMatched") or nid == top_root:
            return True
        nm = _norm(r.get("name", ""))
        sc = float(r.get("score", 0.0))
        return len(nm) >= 2 and (sc >= 0.30 or r.get("approved"))

    has_readable_desc_memo: dict[int, bool] = {}

    def _has_readable_subtree(nid: int, seen: set[int]) -> bool:
        if nid in has_readable_desc_memo:
            return has_readable_desc_memo[nid]
        if nid in seen:
            return False
        seen.add(nid)
        ok = _is_readable(nid) or any(
            not rows[c].get("excluded") and _has_readable_subtree(c, seen)
            for c in ch_pre.get(nid, [])
        )
        has_readable_desc_memo[nid] = ok
        return ok

    for i, r in enumerate(rows):
        if r.get("excluded") or i == top_root or r.get("anchorMatched"):
            continue
        if not _has_readable_subtree(i, set()):
            r["excluded"] = True
            r["autoExcludedReason"] = "نص غير مقروء — مستبعد تلقائيًا (ليس اسمًا)"
            report["auto_excluded_artifacts"] += 1

    # 5. FULL-TREE COMPLETION AUDIT: REACHABILITY TO LAST LEAF, SUGGESTED PARENTS & ARABIC DOUBT SPOTS
    priority(tree)
    ch_final, sizes_final = graph(tree)
    top_root = tree.get("root")

    # Compute reachability and depth from top_root down to the very last leaf
    depth_map: dict[int, int] = {}
    if top_root is not None and 0 <= top_root < len(rows) and not rows[top_root].get("excluded"):
        stack = [(top_root, 0)]
        while stack:
            cur, dp = stack.pop()
            if cur in depth_map:
                continue
            depth_map[cur] = dp
            for child_id in ch_final.get(cur, []):
                if not rows[child_id].get("excluded"):
                    stack.append((child_id, dp + 1))

    def _full_path(nid: int, max_hops: int = 8) -> str:
        parts = []
        seen = set()
        cur: int | None = nid
        while cur is not None and cur not in seen and len(parts) < max_hops:
            seen.add(cur)
            nm = (rows[cur].get("name") or "").strip() or "غير مقروء"
            parts.append(nm)
            cur = rows[cur].get("parent")
        return " بن ".join(parts)

    active_all = [i for i, r in enumerate(rows) if not r.get("excluded")]
    connected_ids = [i for i in active_all if i in depth_map]
    unlinked_all_ids = [i for i in active_all if i not in depth_map]
    leaf_count = sum(
        1 for i in connected_ids
        if not any(not rows[c].get("excluded") for c in ch_final.get(i, []))
    )

    def _suggest_parents_for(nid: int, limit: int = 3) -> list[dict[str, Any]]:
        if not connected_ids:
            return []
        rb = rows[nid].get("bbox") or [0, 0, 0, 0]
        cx = (rb[0] + rb[2]) / 2.0
        cy = (rb[1] + rb[3]) / 2.0
        cands = []
        for cid in connected_ids:
            if cid == nid or _would_cycle(rows, nid, cid):
                continue
            cname = (rows[cid].get("name") or "").strip()
            if not cname:
                continue
            cb = rows[cid].get("bbox") or [0, 0, 0, 0]
            ox = (cb[0] + cb[2]) / 2.0
            oy = (cb[1] + cb[3]) / 2.0
            dist = math.hypot(ox - cx, oy - cy)
            cands.append((dist, cid))
        cands.sort(key=lambda x: x[0])
        out = []
        for dist, cid in cands[:limit]:
            out.append({
                "id": cid,
                "ui_id": f"r{cid}",
                "name": (rows[cid].get("name") or "").strip(),
                "full_name": _full_path(cid, 4),
                "distance_px": round(dist, 1),
                "bbox": rows[cid].get("bbox"),
            })
        return out

    # Load verified Arabic name lexicon to avoid flagging clearly-correct common Arabic names as doubts!
    from pathlib import Path as _Path
    from multi import common as _common_names
    _lex_norm = {_norm(x) for x in _common_names if _norm(x)}
    _names8 = _Path(__file__).with_name("names8.txt")
    if _names8.exists():
        _lex_norm.update(_norm(x) for x in _names8.read_text(encoding="utf-8-sig").split() if _norm(x))

    doubts: list[dict[str, Any]] = []
    for i in active_all:
        r = rows[i]
        nm = (r.get("name") or "").strip()
        nnm = _norm(nm)
        sc = float(r.get("score", 0.0))
        is_unlinked_head = (r.get("parent") is None and i != top_root)
        is_unlinked = (i not in depth_map)
        br = r.get("branch11") or ""
        stop = r.get("stop") or ""
        approved = bool(r.get("approved"))
        in_lex = nnm in _lex_norm

        # Collect disconnected heads with suggested parents
        if is_unlinked_head:
            if stop == "gap":
                reason_ar = "فجوة بصرية في الغصن منعت الربط التلقائي بالجذر أو فروعه"
            elif stop == "component":
                reason_ar = "منفصل بصريًا عن مكونات الشجرة الرئيسية"
            elif stop == "gate":
                reason_ar = "عقدة غير متصلة عبر بوابة الغصن الرئيسي"
            else:
                reason_ar = "خارج سلسلة الجذر المحدد — يمكنك ربطه بأب داخل الشجرة أو تجاوزه واستبعاده"
            report["unmatched"]["disconnected_nodes"].append({
                "id": i,
                "ui_id": f"r{i}",
                "name": nm or "غير مقروء",
                "kind": r.get("kind", ""),
                "score": round(sc, 3),
                "affected": sizes_final[i],
                "stop": stop,
                "bbox": r.get("bbox"),
                "reason": reason_ar,
                "suggested_parents": _suggest_parents_for(i, limit=3),
            })

        # Build concise, high-signal Arabic "موطن الشك" — NEVER bother the user with clearly-correct known Arabic names!
        name_doubts: list[str] = []
        rel_doubts: list[str] = []

        if not approved:
            if not nm:
                name_doubts.append("الاسم فارغ أو لم يُقرأ من الصورة")
            elif in_lex:
                if sc < 0.72:
                    name_doubts.append(f"قراءة الاسم غير مؤكدة (ثقة {int(round(sc * 100))}%)")
            else:
                if len(nnm) <= 2:
                    name_doubts.append("الاسم قصير جدًا أو قد يكون مقصوصًا في الصورة")
                elif sc < 0.92:
                    name_doubts.append(f"اسم غير شائع بثقة ({int(round(sc * 100))}%) — تأكد من الإملاء")

        if is_unlinked_head:
            rel_doubts.append(
                f"غير مربوط بالجذر أو فروعه (يؤثر على {sizes_final[i]} فرد)"
            )
        elif not approved:
            if br in ("crossing", "ambiguous"):
                rel_doubts.append("تقاطع أو التباس بين أكثر من غصن محتمل للأب")
            elif br == "gap" and sizes_final[i] >= 3:
                rel_doubts.append(f"فجوة بصرية في غصن فرع رئيسي (يؤثر على {sizes_final[i]} فرد)")

        if name_doubts or rel_doubts:
            if is_unlinked_head:
                dtype = "unlinked"
            elif name_doubts and rel_doubts:
                dtype = "both"
            elif name_doubts:
                dtype = "name"
            else:
                dtype = "relation"

            pid = r.get("parent")
            pname = (rows[pid].get("name") or "").strip() if pid is not None else ""
            alts = []
            for a in (r.get("alternatives") or []) + (r.get("suggestions") or []):
                if isinstance(a, str) and a.strip() and a.strip() != nm and a.strip() not in alts:
                    alts.append(a.strip())

            doubts.append({
                "id": i,
                "ui_id": f"r{i}",
                "name": nm or "غير مقروء",
                "full_name": _full_path(i, 5),
                "father_id": pid,
                "father_ui_id": f"r{pid}" if pid is not None else None,
                "father_name": pname,
                "score": round(sc, 3),
                "affected": sizes_final[i],
                "doubt_type": dtype,
                "doubt_spots": name_doubts + rel_doubts,
                "alternatives": alts[:4],
                "bbox": r.get("bbox"),
                "suggested_parents": _suggest_parents_for(i, limit=3) if is_unlinked_head else [],
            })

            if name_doubts and not is_unlinked_head:
                report["unmatched"]["low_confidence_nodes"].append({
                    "id": i,
                    "ui_id": f"r{i}",
                    "name": nm or "غير مقروء",
                    "score": round(sc, 3),
                    "affected": sizes_final[i],
                    "doubt_spots": name_doubts,
                    "bbox": r.get("bbox"),
                })

    # Sort: unlinked subtrees by descendants desc; doubts by (unlinked first, empty name, affected desc, low score)
    report["unmatched"]["disconnected_nodes"].sort(key=lambda x: -x["affected"])
    report["unmatched"]["low_confidence_nodes"].sort(key=lambda x: (-x["affected"], x["score"]))
    doubts.sort(
        key=lambda x: (
            0 if x["doubt_type"] == "unlinked" else (1 if x["name"] == "غير مقروء" else (2 if x["doubt_type"] in ("both", "name") else 3)),
            -x["affected"],
            x["score"],
        )
    )

    report["doubts"] = doubts
    report["completion"] = {
        "total_active": len(active_all),
        "connected_to_root": len(connected_ids),
        "unlinked_total_people": len(unlinked_all_ids),
        "unlinked_subtree_count": len(report["unmatched"]["disconnected_nodes"]),
        "max_depth": max(depth_map.values()) if depth_map else 0,
        "leaf_count": leaf_count,
        "completion_pct": round(100.0 * len(connected_ids) / max(1, len(active_all)), 1),
        "auto_excluded_artifacts": report["auto_excluded_artifacts"],
        "doubt_total": len(doubts),
        "doubt_name_count": sum(1 for d in doubts if d["doubt_type"] in ("name", "both")),
        "doubt_relation_count": sum(1 for d in doubts if d["doubt_type"] in ("relation", "both")),
    }
    tree["anchorReport"] = report
    return report
