# Components: sizes and states (#72, 2026-11-18)

One source: the `:root` scale and the `:is(.app, .app-layer)` block at the end of `apps/web/src/styles/app.css`. It
applies to every screen inside the app frame (`.app`) and to what is drawn above it outside the frame (`.app-layer`:
the «بادر» sheet). Welcome, sign-in and joining screens are outside the frame and keep their larger first-visit size.

| Component | Size | States | Notes |
|---|---|---|---|
| Page title `.title` | 22px / 30px | | One per screen |
| Section title `.subtitle` | 17px / 26px | | Sheets use the same |
| Running text, `.lead` | 15px | | |
| Help, meta `.hint` | 13px / 20px | | Never the only place of what is needed to decide |
| Badge, count, chip `.type-chip`, `.cnt` | 12px | | The smallest text in the app |
| Field `input`, `select` | 48px high, 16px text | focus ring | 16px keeps iOS from zooming |
| Label to field | 6px | | `--gap-field` |
| Between groups of fields | 16px | | `--gap-group` |
| Main button `.btn.primary` | 48px | busy, disabled | |
| Button `.btn`, `.btn.small` | 44px touch | | The look stays small |
| Icon button `.icon-btn` in sheets, `.icon-btn.round` | 44 × 44 touch | | Call, WhatsApp, close |
| Switch `.seg` | 38px buttons in a 3px frame (44px together) | `aria-pressed` | Views of the same thing |
| Top tabs `.toptabs` | 44px, 14px | selected, count | Scroll sideways when they do not fit; never cut |
| Card `.card` | padding 12 × 16 | | No paragraph margins inside |
| Post actions | 44px each | liked, saved, busy | The word under the icon is dropped below 300px of card width; counts stay |

Bars publish their real heights as CSS variables (`--app-top-h`, `--toptabs-h`, `--app-bottom-h`, `--dock-h`, see
`frame/useBarHeight.ts`), so sticky bars stack under each other and the page ends just above the bottom bars at any
text size.

Exceptions: text inside drawings (the tree's SVG at 11 drawing units, scaled with the zoom) and the two digits in the
32px completion ring (10px).
