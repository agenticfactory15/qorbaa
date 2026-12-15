"""Reusable, honest one-to-one benchmark comparing predicted tree against reference GEDCOM."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment

from .arabic_utils import char_similarity, levenshtein, normalize_arabic
from .gedcom import GedcomTree, parse_gedcom_file, parse_gedcom_text, validate_gedcom


def _ancestral_chain(tree: GedcomTree, pid: str) -> list[str]:
    chain: list[str] = []
    cur: str | None = pid
    seen: set[str] = set()
    while cur and cur in tree.persons and cur not in seen:
        seen.add(cur)
        chain.append(normalize_arabic(tree.persons[cur].given_name))
        cur = tree.persons[cur].father_id
    return chain


def _child_name_multiset(tree: GedcomTree, pid: str) -> Counter[str]:
    return Counter(
        normalize_arabic(tree.persons[cid].given_name)
        for cid in tree.persons[pid].children_ids
        if cid in tree.persons
    )


def _multiset_jaccard(a: Counter[str], b: Counter[str]) -> float:
    if not a and not b:
        return 0.5  # neutral for two leaves
    inter = sum((a & b).values())
    union = sum((a | b).values())
    return inter / union if union else 0.0


def evaluate_trees(
    pred_tree: GedcomTree,
    ref_tree: GedcomTree,
    pred_gedcom_text: str | None = None,
    processing_seconds: float | None = None,
) -> dict:
    """Compute strict one-to-one genealogical accuracy metrics via optimal bipartite matching."""
    pred_ids = list(pred_tree.persons.keys())
    ref_ids = list(ref_tree.persons.keys())
    n_p, n_r = len(pred_ids), len(ref_ids)

    pred_norm = {pid: normalize_arabic(pred_tree.persons[pid].given_name) for pid in pred_ids}
    ref_norm = {rid: normalize_arabic(ref_tree.persons[rid].given_name) for rid in ref_ids}

    pred_chains = {pid: _ancestral_chain(pred_tree, pid) for pid in pred_ids}
    ref_chains = {rid: _ancestral_chain(ref_tree, rid) for rid in ref_ids}

    pred_children = {pid: _child_name_multiset(pred_tree, pid) for pid in pred_ids}
    ref_children = {rid: _child_name_multiset(ref_tree, rid) for rid in ref_ids}

    # Build affinity matrix (higher is better; minimum threshold required to accept a match)
    # Name similarity dominates, while father/grandfather/ancestral-chain & children disambiguate repeated Arabic names
    MIN_NAME_SIM = 0.55
    cost = np.full((n_p, n_r), 10.0, dtype=np.float64)

    for i, pid in enumerate(pred_ids):
        pn = pred_norm[pid]
        pc = pred_chains[pid]
        p_father = pc[1] if len(pc) > 1 else ""
        p_grand = pc[2] if len(pc) > 2 else ""
        p_ch = pred_children[pid]

        for j, rid in enumerate(ref_ids):
            rn = ref_norm[rid]
            nsim = 1.0 if pn == rn else char_similarity(pn, rn)
            if nsim < MIN_NAME_SIM:
                continue

            rc = ref_chains[rid]
            r_father = rc[1] if len(rc) > 1 else ""
            r_grand = rc[2] if len(rc) > 2 else ""

            fsim = char_similarity(p_father, r_father) if (p_father or r_father) else 1.0
            gsim = char_similarity(p_grand, r_grand) if (p_grand or r_grand) else 1.0

            # Ancestral prefix overlap (up to 5 ancestors above self)
            anc_k = min(len(pc), len(rc), 6)
            if anc_k > 1:
                anc_sim = sum(char_similarity(pc[k], rc[k]) for k in range(1, anc_k)) / (anc_k - 1)
            else:
                anc_sim = 0.5

            csim = _multiset_jaccard(p_ch, ref_children[rid])

            # Combined score in [0, 1]
            score = 0.45 * nsim + 0.22 * fsim + 0.13 * gsim + 0.10 * anc_sim + 0.10 * csim
            cost[i, j] = 1.0 - score

    matched_p_to_r: dict[str, str] = {}
    matched_r_to_p: dict[str, str] = {}
    if n_p > 0 and n_r > 0:
        row_ind, col_ind = linear_sum_assignment(cost)
        for r_idx, c_idx in zip(row_ind, col_ind):
            if cost[r_idx, c_idx] < 5.0:  # valid candidate above MIN_NAME_SIM
                pid = pred_ids[r_idx]
                rid = ref_ids[c_idx]
                matched_p_to_r[pid] = rid
                matched_r_to_p[rid] = pid

    tp_indis = len(matched_p_to_r)
    ind_prec = tp_indis / n_p if n_p else 0.0
    ind_rec = tp_indis / n_r if n_r else 0.0
    ind_f1 = (2 * ind_prec * ind_rec / (ind_prec + ind_rec)) if (ind_prec + ind_rec) else 0.0

    # Name accuracy & CER on matched individuals
    exact_matches = 0
    norm_matches = 0
    total_edit_dist = 0
    total_ref_chars = 0
    name_mismatches = []

    for pid, rid in matched_p_to_r.items():
        p_raw = pred_tree.persons[pid].given_name
        r_raw = ref_tree.persons[rid].given_name
        p_n = pred_norm[pid]
        r_n = ref_norm[rid]
        if p_raw == r_raw:
            exact_matches += 1
        if p_n == r_n:
            norm_matches += 1
        else:
            name_mismatches.append({
                "pred_id": pid,
                "ref_id": rid,
                "pred_name": p_raw,
                "ref_name": r_raw,
            })
        total_edit_dist += levenshtein(p_n, r_n)
        total_ref_chars += max(len(r_n), 1)

    exact_name_acc = exact_matches / tp_indis if tp_indis else 0.0
    norm_name_acc = norm_matches / tp_indis if tp_indis else 0.0
    cer = total_edit_dist / total_ref_chars if total_ref_chars else 1.0

    # Father-child relationship metrics (PRIMARY METRIC)
    ref_edge_set = set(ref_tree.edges)
    pred_edge_set = set(pred_tree.edges)

    tp_edges = 0
    incorrect_edges = []
    matched_ref_edges: set[tuple[str, str]] = set()
    for pf, pc in pred_edge_set:
        if pf in matched_p_to_r and pc in matched_p_to_r:
            rf = matched_p_to_r[pf]
            rc = matched_p_to_r[pc]
            if (rf, rc) in ref_edge_set:
                tp_edges += 1
                matched_ref_edges.add((rf, rc))
            else:
                true_rf = ref_tree.persons[rc].father_id
                incorrect_edges.append({
                    "pred_child": pred_tree.persons[pc].given_name,
                    "pred_father": pred_tree.persons[pf].given_name,
                    "ref_child": ref_tree.persons[rc].given_name,
                    "ref_true_father": ref_tree.persons[true_rf].given_name if true_rf and true_rf in ref_tree.persons else None,
                    "pred_child_id": pc,
                    "ref_child_id": rc,
                })
        else:
            incorrect_edges.append({
                "pred_child": pred_tree.persons[pc].given_name,
                "pred_father": pred_tree.persons[pf].given_name,
                "ref_child": None,
                "ref_true_father": None,
                "pred_child_id": pc,
                "ref_child_id": None,
            })

    rel_prec = tp_edges / len(pred_edge_set) if pred_edge_set else 0.0
    rel_rec = tp_edges / len(ref_edge_set) if ref_edge_set else 0.0
    rel_f1 = (2 * rel_prec * rel_rec / (rel_prec + rel_rec)) if (rel_prec + rel_rec) else 0.0

    # Complete ancestral-path accuracy (all reference individuals)
    exact_ancestral_paths = 0
    for rid in ref_ids:
        pid = matched_r_to_p.get(rid)
        if not pid:
            continue
        r_chain = ref_chains[rid]
        p_chain = pred_chains[pid]
        # Allow legitimate extra ancestor prefix above ref root (e.g., tribe/clan on trunk)
        if p_chain[: len(r_chain)] == r_chain:
            exact_ancestral_paths += 1
    ancestral_path_acc = exact_ancestral_paths / n_r if n_r else 0.0

    missing_indis = [
        {
            "ref_id": rid,
            "name": ref_tree.persons[rid].given_name,
            "father": ref_tree.persons[ref_tree.persons[rid].father_id].given_name
            if ref_tree.persons[rid].father_id in ref_tree.persons
            else None,
        }
        for rid in ref_ids
        if rid not in matched_r_to_p
    ]
    invented_indis = [
        {
            "pred_id": pid,
            "name": pred_tree.persons[pid].given_name,
            "father": pred_tree.persons[pred_tree.persons[pid].father_id].given_name
            if pred_tree.persons[pid].father_id in pred_tree.persons
            else None,
        }
        for pid in pred_ids
        if pid not in matched_p_to_r
    ]
    missing_edges = [
        {
            "ref_father": ref_tree.persons[rf].given_name,
            "ref_child": ref_tree.persons[rc].given_name,
            "ref_father_id": rf,
            "ref_child_id": rc,
        }
        for (rf, rc) in ref_edge_set - matched_ref_edges
    ]

    ged_validation = validate_gedcom(pred_gedcom_text) if pred_gedcom_text is not None else None

    return {
        "counts": {
            "ref_individuals": n_r,
            "pred_individuals": n_p,
            "matched_individuals": tp_indis,
            "missing_individuals": len(missing_indis),
            "invented_individuals": len(invented_indis),
            "ref_edges": len(ref_edge_set),
            "pred_edges": len(pred_edge_set),
            "matched_edges": tp_edges,
            "missing_edges": len(missing_edges),
            "incorrect_edges": len(incorrect_edges),
        },
        "metrics": {
            "individual_precision": round(ind_prec * 100, 2),
            "individual_recall": round(ind_rec * 100, 2),
            "individual_f1": round(ind_f1 * 100, 2),
            "exact_name_accuracy": round(exact_name_acc * 100, 2),
            "normalized_name_accuracy": round(norm_name_acc * 100, 2),
            "cer": round(cer * 100, 2),
            "relationship_precision": round(rel_prec * 100, 2),
            "relationship_recall": round(rel_rec * 100, 2),
            "relationship_f1": round(rel_f1 * 100, 2),
            "ancestral_path_accuracy": round(ancestral_path_acc * 100, 2),
            "gedcom_valid": ged_validation["valid"] if ged_validation else None,
            "processing_seconds": round(processing_seconds, 2) if processing_seconds is not None else None,
        },
        "gedcom_validation": ged_validation,
        "diagnostics": {
            "name_mismatches_sample": name_mismatches[:30],
            "missing_individuals_sample": missing_indis[:30],
            "invented_individuals_sample": invented_indis[:30],
            "incorrect_edges_sample": incorrect_edges[:30],
            "missing_edges_sample": missing_edges[:30],
        },
    }


def benchmark_gedcom_files(pred_ged: Path | str, ref_ged: Path | str, processing_seconds: float | None = None) -> dict:
    pred_text = Path(pred_ged).read_text(encoding="utf-8-sig", errors="replace")
    pred_tree = parse_gedcom_text(pred_text)
    ref_tree = parse_gedcom_file(ref_ged)
    return evaluate_trees(pred_tree, ref_tree, pred_gedcom_text=pred_text, processing_seconds=processing_seconds)
