# Join and lineage verification (WP3, server slice)

Sources: #234 §3.1–§3.2 (GAP-R1, GAP-R2, GAP-R3), D-263, D-272, D-276–D-279, FAMILY-APPS-CONTRACTS C4. Acceptance tests: `services/api/test/join-verification.test.ts` (W3-01…W3-26). Migration `065_lineage_claim_waves.sql` (additive). The WP3 screens come in a later slice.

## Scope
A **new lineage claim** is a person not in the tree who says he is the son or daughter of a recorded man (`/join/claim-child` + `/join/answer`). Claims on an existing record (`/join/claim`, `/i/:token`) still verify at once after the check.

## States (`verification_case.state`)
- `pending_confirm`: the family question was answered correctly. The account, session and a personal-scope person exist; there is no lineage membership and no link to the father. Status shows «علاقتك بالعائلة تحت التأكيد».
- `verified`: the family's rule was met; the claimant is placed under the father once, in the same transaction (row lock). Other asks close; a late answer changes nothing. The personal-scope people and relations keep their ids; nothing is merged.
- `disputed`: an asked relative answered «المعلومات غير صحيحة» before confirmation. Linking stops. The family moderator sees it (`GET /api/claims/disputes`); the app never resolves it.
- `expired_unlinked`: two waves ended without a decision. The account and personal scope stay. The moderator's queue is `GET /api/claims/unlinked`.

«لا أعرفه» neither helps nor blocks.

## Waves (GAP-R2)
- Each wave asks at most 3 people and lasts 7 days from its start. Wave 2 asks the next 3 eligible people, never the same ones. There is never a third wave.
- `JoinService.sweepClaims(now)` moves the cases, one transaction per case; a failure is logged and the others continue. It is idempotent, ignores `disputed` cases, and runs hourly from `MaintenanceService.run()`.

## Who is asked
- **Who is eligible:** active accounts of living blood relatives of the claimed father, closest first. Among people equally close, the one recorded first in the tree comes first.
- **Never asked:**
  - the claimant;
  - anyone with a block in either direction;
  - under the conservative policy, anyone who is not a family moderator (D-277).
- **Women claimants (D-101, D-154, D-278):** a woman with the default name audience is asked only of women of the family and her mahrams through her father. Her mother is unknown, so nobody is counted through her.
- **What askees see:** only the claimed nasab, the wave, the expiry and, where there is one, the invite context. A family link carries only «أحد أفراد العائلة», never who shared it. A personal invite carries the inviter's relation, unless the inviter is a woman hidden from that askee. The claimant never learns who was asked.
- **Moderators' queues:** a woman claimant's typed name is shown only to a moderator allowed to see it (D-101, D-278); others read «كريمة» and the relation.
- **Answer window:** an ask can be answered only while its wave lasts (`409 ask_expired`).

## Thresholds (GAP-R1)
Read from the family's latest `family_policy` when the case opens (no row means flexible):

| Policy | Rule |
|---|---|
| Flexible | 1 «نعم» |
| Balanced | 2 «نعم» |
| Conservative | one moderator's «نعم» (D-277) |
| Custom | `rules.claim_lineage.required` (1–3); without it, the custom «إضافة نسب» approval decides |

## Pending scope (D-272)
While the claim is unconfirmed and the claimant has no lineage family, he may add and invite only his own spouse and children. Anything else returns `403 pending_scope`. This covers adding relatives, inviting, the profile's «أضف» for mother, milk mother and maternal uncle, linking a milk mother, and setting a mother on anyone but his own child. No family service is opened.

## Matching and the invite check
- **Match tiers:** `/join/match` adds `tier`:
  - `exact`: the given name, father and grandfather fit one record;
  - `possible`: only the given name and father fit, or several records fit;
  - `none`: nothing fits.
- **Same-name families (D-276):** `/join/start` for a name already used by a family returns `409 same_name_family_exists`. The response lists those families by `ref`, `name`, `tribe` and `trees`. `card` holds `about` and `stats` only when the family has a published link page (/f/:slug); otherwise it is empty. The joiner then either joins one of them (`familyRef` in claim, match or claim-child) or sends `differentFamily: true`, which creates the new family at once.
- **The invite check (GAP-R3, D-279)** never asks for a name the invite shows:
  - it asks for the father;
  - if the father is the inviter, it asks for the grandfather, or else the mother;
  - then a woman's husband;
  - then a recorded child.
  - With no safe question, the invite page shows `fallback: 'relatives_confirm'` and no attempt is spent. `POST /api/invites/:token/relatives-confirm` then opens the same state machine; the inviter is asked first. The person record gets the account only once the claim is confirmed.
