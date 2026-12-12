# #260 REC-06 · Screen parity with the approved prototype (family-app journey)

**Method.** Real browser (Chrome via Playwright), real API and PostgreSQL 16, synthetic family only. The run uses `tools/recovery/walk-app.cjs` at 390 px, light and dark, full-page. It walks: join with app intent → new family → tree created → family setup → family invite link → wizard → publish → celebration → console → governance → tree → relatives → completion → personal invites.

The prototype screens come from `prototype/family-apps-r1` at 2add22d. Each screen was set through the prototype's own saved state and captured inside its device frame at the same width.

Every run: zero page errors and zero horizontal overflow, in both themes. The copy scan (`tools/recovery/proto-strings.mjs`) gave leads only. Most of its "missing" strings were wording or mock data. The verdicts below come from comparing the screenshots themselves.

| Screen | Prototype | Before | Verdict / change |
|---|---|---|---|
| Family search, families found | `results` | «إنشاء عائلة جديدة» created a second tree at once | **Corrected.** Confirmation names how many families were reviewed (UX02). `RecoveryNewFamilyConfirm` |
| Tree created | `app-choice` | Two buttons with loose hints | **Corrected.** Two choice cards (title + meaning); the app card is primary for app intent |
| Family setup | `setup` | «التعريف بالعائلة» and governance were each shown twice (list + card) | **Corrected.** One list; optional steps marked «(اختياري)»; each step is a heading |
| Family invite kit | `invite-kit` | Text, WhatsApp, copy only | **Corrected.** «كيف يظهر الرابط في واتساب» card and a QR code (existing component reused). The card shows the page's real public preview, not the family name (see deviations) |
| Invite text | — | «عائلة عائلة …» when the stored name starts with «عائلة» | **Corrected** (server). `recovery-invite-text.test.ts` |
| Wizard | `wizard` | No summary; tabs without the eye mark; themes as a text list; logo as a list; address hint only; default address «myfamily» for every family | **Corrected.** Summary (icon, name, address, theme); «معاينة فقط» note; eight theme miniatures from the theme data; segmented logo choice with its hint; lock path «قبل أول تثبيت / بعد أول تثبيت» with the warning; address from the family name (`suggestFamilySlug`). `RecoveryWizardParity` |
| Wizard, dark | — | The preview card kept the family's light colours; its heading was nearly invisible | **Corrected.** Brand colours apply only to the phone frame |
| First publication | `published` | Stayed on the edit form with a small note | **Corrected.** «مبروك! أصبح لعائلتكم تطبيقها الخاص», then «التالي: ادعُ أفراد العائلة», «ادخل إلى تطبيق عائلتكم», «لوحة التطبيق» |
| Console overview | `console` | Statistics as a list; no next step | **Corrected.** The same privacy-safe aggregates as tiles (counts under five stay hidden); invite card «ساهم في جمع المزيد من أفراد العائلة» |
| Relatives | `relatives` | Close | **Verified, minor differences.** No completion ring beside the title; batch add sits inside the add sheet rather than as a page button |
| Completion | `completion` | Same functions, different wording | **Verified (behaviour).** Wording differs; no field missing |

## Deviations kept (need an owner decision, not built)

- **Revoking the family invite link** (prototype console «أبطل الرابط الحالي وأنشئ غيره»). Neither the server nor the approved technical plan (WP7) supports it. Building it would be a new security capability.
- **A family-specific WhatsApp preview** («عائلة الوادي في قُربى»). Crawlers read the static page metadata, which is generic today. Per-family preview metadata is server work with a privacy rule (family name and Qurba's logo only). The card states the real preview so it promises nothing that does not happen.

**Owner decision 2026-12-12 («اتفق مع توصيتك»):** both are approved and built as separate PRs: the WhatsApp preview as D-290 (#262), and link revoke as D-291 (the next PR, stacked on #262).

## Not verified here

- Real devices (iOS, Android), installation and notifications on a phone.
- WhatsApp's actual rendering.
- Every remaining state of the member journey (C/D: install, push denied, revoked, multi-app, expired invites). These are covered by component tests and the integrated rig, not screen by screen.

Evidence (local, synthetic): `C:\qorbaa\evidence\walk3`, `walk4` (product, light/dark) and `C:\qorbaa\evidence\proto` (prototype).
