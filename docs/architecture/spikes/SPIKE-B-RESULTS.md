# Spike B results: tree rendering (emulated stage)

| | |
|---|---|
| Date | 2026-11-12 |
| Plan | `docs/architecture/VALIDATION-PLAN.md`, Spike B |
| Code | `spikes/tree-render/` (experiment code only): `src/layout.mjs` (layout, no DOM), `src/svg-renderer.mjs` (draws the layout), `index.html` (search, list view, pan and zoom), `bench.mjs` (measurements), `test-layout.mjs` |
| Data | `tools/synth-tree`, seed 1448, invented names; 10k and 100k families |
| Machine | 2 vCPU Xeon 2.1 GHz, 8 GB, headless Chromium 153, phone viewport 390×780 @2x with touch, CPU throttling 1× / 4× / 6× |
| Status | **Emulated stage passes every measurable criterion.** The verdict still needs the real devices of the plan (B1–B5 on phones, B6 and B7 by the owner, VoiceOver for B8). Renderer not chosen yet. |

## What was built

- **Layout separated from rendering** (ADR-0016): `layout(nodes)` returns positions and edges only; a Canvas renderer could use the same output. Top-down tidy tree, parent centred over its children, **eldest child on the right** (RTL). Tested invariants: no overlap on any row, parents centred, eldest on the right; 2,328 checks, 0 failures. Layout of 500 nodes ≈ 1–2 ms; 2,000 nodes ≈ 3 ms.
- **The window the screen asks for:** the focus person, four generations of his fathers above him, and the descendants of the top one, about **500 nodes**; deeper branches start collapsed with a "+N" badge that expands them.
- **SVG renderer** using only design-system tokens (colours, font, radii) in light and dark, with the D-065 markers (registered, not joined, deceased) and a legend.
- **Search** by normalised Arabic name (`@qurba/arabic`): pressing again moves to the next person with the same name; the found person is centred and highlighted.
- **List view** of the same people by generation (B8).

## Results (median of 3 runs)

Throttling is a stand-in: 4× is used here as a mid-range phone and 6× as a low-end phone. It slows JavaScript, style and layout, but not the GPU, so real phones are still required.

| # | Criterion | Pass (mid / low) | 10k at 4× / 6× | 100k at 4× / 6× | Emulated result |
|---|---|---|---|---|---|
| B1 | First render after data arrives | ≤ 1.0 s / ≤ 2.0 s | 242 ms / 367 ms | 202 ms / 287 ms | Pass |
| B2 | Pan and zoom frame rate | ≥ 50 / ≥ 30 fps | 59.3 / 56.3 fps, 0 frames over 50 ms | 60 / 58.7 fps, 0 frames over 50 ms | Pass |
| B3 | Expanding a branch (no fetch) | ≤ 300 / ≤ 600 ms | 272 / 329 ms | 188 / 336 ms | Pass (tight at 4×) |
| B4 | Search → centred and highlighted | ≤ 500 ms / ≤ 1 s | 27 / 35 ms | 26 / 37 ms | Pass |
| B5 | Memory, no growth over a session | ≤ 150 / ≤ 200 MB | JS heap 3.3–3.8 MB, ≈ 10,800 DOM nodes | 3-minute soak at 6× (92 cycles of pan, zoom, expand, search): heap 2.1 → 2.2 MB | Pass for the JS heap; full tab and GPU memory need the devices |
| B6 | Arabic text | Correct joining, no clipping, 3 zoom levels | Reviewed at 0.5×, 1× and 2×, light and dark, with IBM Plex Sans Arabic | | Pass after one fix (below) |
| B7 | Milk, in-law and disputed styles | Owner's approval | Not in this window (it shows the paternal line only) | | Pending |
| B8 | List parity and accessibility | Same people; axe 0 | Same people: yes; axe: 0 violations in tree view and list view | | Pass; VoiceOver pending |

At 1× (this VM unthrottled) every timing is under 55 ms and pan and zoom hold 60 fps.

## Findings

1. **Pan and zoom must move a painted layer, not repaint the SVG.** The first version changed the SVG `transform` on every frame: at 6× it ran at **6.6 fps** (fail). Drawing the SVG once inside a stage and moving the stage with a CSS transform (`will-change: transform`) lets the compositor move painted tiles: **56–59 fps** at 6×. This is a rule for the real renderer.
2. **Arabic joins across inline elements.** In the list, «سليمان» followed directly by a `<small>` label lost its final ن, because Chrome shaped it as joined to the label. A space (or a block element) between them fixed it. Rule: never put an Arabic word directly against another inline element.
3. **Zoomed far out (0.5×) the second line is too small to read.** The real screen should hide it below about 0.7× (level of detail) and show the name only.
4. **The tidy layout is wide:** each subtree takes one slot per leaf, so the rows of the ancestors carry long edges across the screen. A compact layout (contour-based) is a refinement for the real engine; it does not affect the measurements.
5. **Expanding is the slowest step** (it re-runs the layout and redraws all ≈ 500 nodes). At 4× it is 272 ms against 300. Redrawing only the changed nodes would give headroom; to be checked on the mid-range device first.

## Owner review and the phone design (D-068)

On his phone the owner found that pan and zoom get people lost. The phone tree is now a **one-person focus view** (`spikes/tree-render/focus/`), which needs no pan, zoom or large drawing: each screen is a few dozen buttons, so B1–B5 are no longer a risk on phones. The SVG renderer and its numbers above still apply to the **full drawn tree on tablets and computers**. B6 (Arabic text) and B8 (accessibility) still apply to both views.

## Screenshots

`docs/architecture/spikes/spike-b/`: tree at 0.5× and 1× (light), 2× (dark), and the list view. All generated by `bench.mjs`.

## What remains for the decision

| Item | Needs |
|---|---|
| B1–B5 on real phones | The four devices of the plan; open `spikes/tree-render/index.html` served on the local network, run the same steps, record the screen |
| B6 on iPhone | Safari's SVG text shaping and the CSS `rx` property on rectangles (supported in Chrome; to confirm in Safari) |
| B7 | A window that includes milk, in-law and disputed links, shown to the owner |
| B8 | VoiceOver on the list view |

**Recommendation for now:** keep SVG with the composited stage as the candidate. Do not build the Canvas fallback unless the mid-range phone fails B2 or B3.

## How to run

```
pnpm install
node spikes/tree-render/test-layout.mjs        # layout invariants
node spikes/tree-render/bench.mjs              # full run, writes results/bench.json and screenshots (~7 min)
node spikes/tree-render/bench.mjs --quick      # one run per setting
```
