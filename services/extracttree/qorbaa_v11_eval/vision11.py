"""Independent foreground views, repeated glyph exemplars, local branch audit.
Enhanced with:
1. Full-box interior for wide/elongated script/line/limb nodes (prevents ellipse corner-cropping of Arabic letters).
2. Valley-based 2-line split (handles dots like ب between stacked lines such as عبد / الرحمن and عبد / العزيز).
3. Morphological top-hat + saturation-drop isolation for 3D glossy colored leaves.
4. Horizontal compression scale (0.55x) for kashida-stretched Arabic names on limbs/branches.
5. Adaptive Lab-L fallback so high-contrast badges/leaves never return empty.
"""
import numpy as np
import cv2 as cv
from collections import Counter, defaultdict
from decisions import key, use, suggest, dictionary, priority, graph
import hashlib


def _tophat_leaf_mask(q):
    """Separate sharp white/dark text from 3D glossy colored leaf gradients via morphological top-hat."""
    h, w = q.shape[:2]
    if min(h, w) < 10:
        return None
    up = cv.resize(q, None, fx=2.0, fy=2.0, interpolation=cv.INTER_CUBIC) if max(h, w) < 110 else q
    uh, uw = up.shape[:2]
    y, x = np.ogrid[:uh, :uw]
    inner = ((x - uw / 2) / uw) ** 2 + ((y - uh / 2) / uh) ** 2 < 0.21
    lab = cv.cvtColor(up, cv.COLOR_BGR2LAB)
    hsv = cv.cvtColor(up, cv.COLOR_BGR2HSV)
    L = lab[:, :, 0].astype(np.float32)
    S = hsv[:, :, 1].astype(np.float32)
    vals = L[inner]
    if vals.size < 20:
        return None
    med_L = float(np.median(vals))
    p98_L = float(np.percentile(vals, 98.5))
    p02_L = float(np.percentile(vals, 1.5))
    k_sz = max(13, min(27, int(min(uh, uw) * 0.25) | 1))
    k = cv.getStructuringElement(cv.MORPH_ELLIPSE, (k_sz, k_sz))
    if (p98_L - med_L) >= (med_L - p02_L):
        bg_L = cv.morphologyEx(L, cv.MORPH_OPEN, k)
        diff_L = np.clip(L - bg_L, 0, 255)
        bg_S = cv.morphologyEx(S, cv.MORPH_CLOSE, k)
        diff_S = np.clip(bg_S - S, 0, 255)
        score = diff_L + 0.35 * diff_S
    else:
        bg_L = cv.morphologyEx(L, cv.MORPH_CLOSE, k)
        score = np.clip(bg_L - L, 0, 255)
    score[~inner] = 0.0
    s_in = score[inner]
    mx = float(np.percentile(s_in, 99.5)) if s_in.size else 0.0
    if mx < 18.0:
        return None
    mask = ((score > 0.36 * mx) & inner).astype(np.uint8) * 255
    if up is not q:
        mask = cv.resize(mask, (w, h), interpolation=cv.INTER_NEAREST)
    if not (0.008 < (mask > 0).mean() < 0.45):
        return None
    return mask


def isolate(q, kind=""):
    h, w = q.shape[:2]
    if min(h, w) < 8:
        return
    y, x = np.ogrid[:h, :w]
    # Wide/elongated script, line, and limb boxes must NOT be cropped by a small ellipse!
    if kind in ("limb", "line", "script"):
        pad = max(1, min(3, min(h, w) // 16))
        inner = np.zeros((h, w), dtype=bool)
        inner[pad : max(pad + 1, h - pad), pad : max(pad + 1, w - pad)] = True
    else:
        inner = ((x - w / 2) / w) ** 2 + ((y - h / 2) / h) ** 2 < 0.215

    hsv = cv.cvtColor(q, cv.COLOR_BGR2HSV)
    lo = q.max(2)
    hi = q.min(2)
    if kind == "limb":
        # Limb labels are light/white text painted directly on dark brown branches; never pick dark branch pixels!
        tests = [(hi > 163) & inner, ((hsv[:, :, 2] > 185) & (hsv[:, :, 1] < 75)) & inner]
    else:
        tests = [(lo < 106) & inner, (hi > 163) & inner]
        if np.median(hsv[:, :, 0][inner]) > 35:
            tests.append((q[:, :, 2] > 180) & (q[:, :, 1] > 153) & inner)
        if kind == "script":
            # Gold/yellow calligraphic ink on dark brown trunk
            tests.append((hsv[:, :, 2] > 170) & (hsv[:, :, 1] > 35) & inner)

    choices = []
    for m in tests:
        if not 0.006 < m.mean() < 0.42:
            continue
        n, L, S, C = cv.connectedComponentsWithStats(m.astype("uint8"))
        if kind in ("limb", "line", "script"):
            ids = [j for j in range(1, n) if S[j, 4] >= max(3, 0.0004 * h * w)]
        else:
            ids = [
                j
                for j in range(1, n)
                if S[j, 4] >= max(2, 0.00028 * h * w)
                and ((C[j, 0] / w - 0.5) ** 2 + (C[j, 1] / h - 0.5) ** 2) < 0.19
            ]
        if not ids:
            continue
        mask = np.isin(L, ids).astype("uint8") * 255
        yy, xx = np.nonzero(mask)
        if len(xx) < 10:
            continue
        choices.append((min(len(ids), 8) + min(len(xx) / (0.08 * w * h), 1), mask))

    if choices:
        return max(choices, key=lambda z: z[0])[1]

    # Adaptive Lab-L fallback so valid colored badges/leaves never return None!
    return _tophat_leaf_mask(q)


def _extract_views_from_mask(mask, kind=""):
    y, x = np.nonzero(mask)
    if len(x) < 10:
        return []
    vals, V = np.linalg.eigh(np.cov(x, y))
    angle = (np.degrees(np.arctan2(V[1, 1], V[0, 1])) + 90) % 180 - 90
    modes = [0]
    if abs(angle) > 9 and vals[1] > 1.55 * vals[0]:
        modes.append(angle)
    result = []
    for theta in modes:
        h, w = mask.shape
        z = int(np.hypot(h, w)) + 4
        M = cv.getRotationMatrix2D((w / 2, h / 2), theta, 1)
        M[:, 2] += [(z - w) / 2, (z - h) / 2]
        a = cv.warpAffine(mask, M, (z, z))
        X, Y, W, H = cv.boundingRect(a)
        a = a[Y : Y + H, X : X + W]
        if min(a.shape) < 3:
            continue

        def view(b, tag):
            t = cv.copyMakeBorder(255 - b, 5, 5, 6, 6, cv.BORDER_CONSTANT, value=255)
            result.append((tag, t))

        view(a, "level" if not theta else "angled")
        if theta:
            view(cv.rotate(a, cv.ROTATE_180), "opposite")
        if not theta and H > 0.52 * W:
            # Improved valley-based 2-line split (handles dots like ب between stacked lines!)
            proj = (a > 0).sum(1).astype(np.float32)
            lo_r, hi_r = int(0.26 * H), int(0.74 * H)
            if hi_r > lo_r:
                mid = lo_r + int(np.argmin(proj[lo_r:hi_r]))
                top_pk = float(proj[:mid].max()) if mid > 2 else 0.0
                bot_pk = float(proj[mid + 1 :].max()) if mid + 2 < H else 0.0
                if top_pk > 3 and bot_pk > 3 and proj[mid] <= min(top_pk, bot_pk) * 0.24:
                    parts = []
                    for line in [a[:mid], a[mid:]]:
                        l, t, w_l, h_l = cv.boundingRect(line)
                        if w_l >= 0.25 * W and h_l >= 0.16 * H:
                            parts.append(cv.resize(line[t : t + h_l, l : l + w_l], (max(4, round(44 * w_l / h_l)), 44)))
                    if len(parts) == 2:
                        # Emit BOTH natural top-to-bottom (RTL: bottom on left, top on right) and reverse order!
                        for j in range(2):
                            view(np.hstack((parts[j], np.zeros((44, 10), np.uint8), parts[1 - j])), "lines" + str(j))
    return result


def views(q, kind=""):
    mask = isolate(q, kind=kind)
    out = _extract_views_from_mask(mask, kind=kind) if mask is not None else []
    # For glossy painted leaves/nodes, also include top-hat views (eliminates 3D highlight interference!)
    if kind in ("paint", "leaf", "round", "badge"):
        th = _tophat_leaf_mask(q)
        if th is not None:
            for tag, v in _extract_views_from_mask(th, kind=kind):
                out.append(("th_" + tag, v))
    return out


def features(view):
    a = cv.resize(255 - view, (48, 24), interpolation=cv.INTER_AREA).astype(np.float32).ravel()
    return a / max(float(np.linalg.norm(a)), 1)


def consensus(rows, bank):
    # Build independent references only from the current page.
    from scipy.spatial import cKDTree

    lex = dictionary()
    inds = [i for i in bank if rows[i]["score"] >= 0.95 and key(rows[i]["name"]) in lex and not rows[i].get("method11")]
    if len(inds) < 3:
        return
    tree = cKDTree([bank[i] for i in inds])
    for i, a in bank.items():
        p = rows[i]
        if p.get("approved") or key(p["name"]) in lex:
            continue
        match = [inds[j] for j in tree.query_ball_point(a, 0.34) if inds[j] != i]
        c = Counter(key(rows[j]["name"]) for j in match)
        if c and max(c.values()) >= 3 and len(c) == 1:
            n = next(iter(c))
            p["prototypeIDs"] = match[:8]
            suggest(p, lex[n])
            if not key(p["name"]) or p["score"] < 0.8:
                use(p, lex[n], "same-page")


def read_final(im, t, infer):
    lex = dictionary()
    bank = {}
    jobs = []
    pending = {}
    for i, p in enumerate(t["rows"]):
        if p.get("excluded") or p.get("approved") or p["kind"] in ("marker", "box", "annotation"):
            continue
        a, b, c, d = p["bbox"]
        q = im[max(0, b) : d, max(0, a) : c]
        if not q.size:
            continue
        kind = p.get("kind", "")
        fingerprint = hashlib.sha256(
            repr((p["bbox"], p.get("angle"), p.get("rotation10"), kind)).encode() + q.tobytes() + b"v11.2"
        ).hexdigest()[:20]
        versions = views(q, kind=kind)
        if versions:
            bank[i] = features(versions[0][1])
        if p.get("crop11") == fingerprint and key(p["name"]):
            continue
        p["crop11"] = fingerprint
        if p["score"] >= 0.84 and key(p["name"]) in lex and not p.get("recut") and kind not in ("limb", "script", "line"):
            continue
        pending[i] = []
        # Cap to top 3 most informative views (keeps raw, mask/tophat, and 2-line/script splits) for fast CPU inference!
        selected_views = versions[:3] if kind not in ("limb", "script", "line") else versions[:4]
        for v_idx, (tag, v) in enumerate(selected_views):
            scales = [0.55, 1.0] if kind in ("limb", "script", "line") else [1.0]
            if v_idx == 0 and p["score"] < 0.70:
                scales.append(1.32)
            for scale in scales:
                entry = {}
                pending[i].append((tag, entry))
                jobs.append((entry, cv.resize(v, None, fx=scale, fy=1, interpolation=cv.INTER_CUBIC)))
    if jobs:
        infer(jobs)
    for i, entries in pending.items():
        p = t["rows"][i]
        votes = [(tag, float(c), s) for tag, e in entries for c, s in e.get("votes", [])]
        p["readings11"] = votes
        # Strong agreement across multiple views
        lex_votes = [(c, key(s), s) for tag, c, s in votes if c >= 0.84 and key(s) in lex]
        counts = Counter(k for c, k, s in lex_votes if c >= 0.88)
        if counts and len(counts) == 1 and max(counts.values()) >= 2:
            n = next(iter(counts))
            suggest(p, lex[n])
            if key(p["name"]) not in lex and (p["score"] < 0.86 or not key(p["name"])):
                use(p, lex[n], "multi-view")
        elif lex_votes:
            # Rescue empty or very low-confidence nodes when a new view (e.g. valley 2-line split or top-hat or kashida compression) gives a strong reading!
            best_c, best_k, _ = max(lex_votes)
            suggest(p, lex[best_k])
            if (not key(p["name"]) and best_c >= 0.86) or (key(p["name"]) not in lex and p["score"] < 0.78 and best_c >= 0.90):
                use(p, lex[best_k], "multi-view")
        # Calligraphic script nodes on trunks: accept a lex reading supported by the prior reading's letters or trunk family title
        if p.get("kind") == "script" and key(p["name"]) not in lex:
            cur_k = key(p["name"])
            script_lex = [(c, key(s)) for tag, c, s in votes if c >= 0.55 and key(s) in lex and len(key(s)) >= 3]
            if script_lex:
                # Prefer a lex reading containing the prior characters as a subsequence (e.g. 'مد' in 'محمد')
                def _subseq(a, b):
                    it = iter(b)
                    return all(ch in it for ch in a)
                matched = [(c, k) for c, k in script_lex if cur_k and _subseq(cur_k, k)]
                if matched:
                    _, bk = max(matched)
                    suggest(p, lex[bk])
                    use(p, lex[bk], "script-view")
        if not key(p["name"]):
            p["needsOCR"] = True
            p.pop("cached", None)
    consensus(t["rows"], bank)
    for p in t["rows"]:
        if key(p["name"]):
            p.pop("needsOCR", None)


def audit(im, t):
    # Remove all other label interiors. Check endpoint connectivity without
    # closing sky gaps. Keep disputed edges as review-only proposals.
    r = t["rows"]
    H, W = im.shape[:2]
    bins = defaultdict(set)
    for i, p in enumerate(r):
        if p.get("excluded"):
            continue
        a, b, c, d = p["bbox"]
        for x in range(a // 128, c // 128 + 1):
            for y in range(b // 128, d // 128 + 1):
                bins[x, y].add(i)
    for i, p in enumerate(r):
        j = p["parent"]
        path = p.get("path", [])
        if j is None or p.get("excluded") or p["kind"] not in ("leaf", "round", "badge") or len(path) < 2:
            continue
        points = np.asarray(path, dtype=np.int32)
        x, y = np.maximum(points.min(0) - 12, 0)
        u, v = np.minimum(points.max(0) + 13, [W, H])
        if (u - x) * (v - y) > 3500000:
            p["branch11"] = "ambiguous"
            continue
        q = im[y:v, x:u]
        if not q.size:
            continue
        B, G, R = cv.split(q)
        mask = ((G < 130) & (B < 145) & (R < 194) & (cv.subtract(G, R) < 13)).astype(np.uint8)
        tube = np.zeros_like(mask)
        cv.polylines(tube, [(points - [x, y]).astype("int32")], False, 1, 17)
        mask &= tube
        nearby = set()
        for X in range(x // 128, u // 128 + 1):
            for Y in range(y // 128, v // 128 + 1):
                nearby.update(bins.get((X, Y), ()))
        cross = []
        for n in nearby - {i, j}:
            a, b, c, d = r[n]["bbox"]
            cx = (a + c) // 2 - x
            cy = (b + d) // 2 - y
            if 0 <= cx < mask.shape[1] and 0 <= cy < mask.shape[0] and tube[cy, cx]:
                cross.append(n)
            cv.ellipse(mask, (cx, cy), (max(1, int(0.39 * (c - a))), max(1, int(0.39 * (d - b)))), 0, 0, 360, 0, -1)
        _, cc = cv.connectedComponents(mask)

        def contacts(node):
            a, b, c, d = node["bbox"]
            near = np.zeros_like(mask)
            cv.ellipse(near, ((a + c) // 2 - x, (b + d) // 2 - y), ((c - a) // 2 + 3, (d - b) // 2 + 3), 0, 0, 360, 1, 5)
            return set(np.unique(cc[near > 0])) - {0}

        common = contacts(p) & contacts(r[j])
        p["branch11"] = "crossing" if cross else "gap" if not common else "ambiguous" if len(common) > 1 else "connected"
        if cross:
            p["intermediate11"] = sorted(cross)
        if p["branch11"] != "connected":
            p["check_spelling"] = True
    priority(t)
