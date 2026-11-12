# Reference prototype

These 29 interactive screens are the **UX source of truth** (see `AGENTS.md` §0). They are the same files as version 27 of the Claude Design artifact «قُربى – تصور التطبيق».

## View it

- **Easiest:** open `viewer.html` in a browser. Every screen works there: buttons, inputs and navigation between screens. WhatsApp links open in a new tab. Pick a screen from the side list, or from the drop-down on a phone.
- **On claude.ai:** open the owner's Design artifact (canvas view with notes). Access is shared within the organisation.
- **On paper:** `assets/qurba-concept-v22.pdf` (39 phone-sized pages, with a pointer to the next button on each).

## What it is, and what it is not

- **It is a fully clickable concept.** Every control does something, and all copy is honest about what works.
- **No persistence.** Nothing is saved: each screen resets when reopened, and screens don't share state.
- **No backend.** There is no login, SMS, push, bank or network call. The OTP is simulated.
- **Sample data.** All names, news, numbers and statistics are **illustrative**.
- **Fund placeholders.** The IBANs are `SA00…` and the licence number and bank name are placeholders.

## Files

| File | Screen |
|---|---|
| `project/canvas.json` | Board layout, titles and notes for the Design canvas |
| `project/Avatar.dc.html` | Shared illustrative-avatar component |
| `project/*.dc.html` | One file per screen. `docs/ux/UX-SPEC.md` §2 lists them. |

## Editing

Follow `AGENTS.md` §4, then:

1. Run `cd ../tests && npm test`.
2. Run the real-runtime check (`docs/quality/TESTING.md`).
3. Rebuild the viewer with `npm run viewer`.
4. Republish the artifact and verify it matches these files.
