# Generated critical permission matrix

> Generated from the [trace map](trace-map.json). Static discovery detects inventory drift. Only independent review establishes adequacy.

- API controllers: 28/28. Component/access consumers: 39.
- GAP-R5 uses the six separate C0 predicates under D-275. A linked test proves only the named assertion.

| Cell | Actor / scope | Expected outcomes | Exact scenario evidence and limit | Independent adequacy | Gap |
|---|---|---|---|---|---|
| PERM-01 | unauthenticated_visitor / none | 401/403 on private resources; preview leaks 0 private names/small counts; SW caches shell only (D-259) | SC-97BE66F9 — A detached used invite stays closed and cannot assign a new session or account link. Existing invite test does not exercise branded crawler metadata. | partial | #223, #228 |
| PERM-02 | non_lineage_relative / verified_account | 403 on inviting family lineage/fund/admin/app; ONLY D-047 (<=4th degree + approved in-law/milk + privacy/blocks) | SC-B6727C81 — Ordinary import duplicate search hides candidates outside verified family. Does not prove family-service isolation for all API resources. | partial | #223 (C0/D-275; all 6 predicates; no cross-family inherited rights) |
| PERM-03 | pending_claimant / pending_confirm_or_disputed | 403 on target family & app; personal scope spouse/children allowed (A10); SA1 push unbound to target family | — | uncovered | #223 (FB-AC06–08 unimplemented) |
| PERM-04 | revoked_or_restricted_member / verified_revoked | 403 immediately after revocation/restart; stale UI cannot mutate DB; push revoked | SC-05A8AEBA — Expanding a compound request cannot bypass the additional family approval; retained vote does not authorize other effects. | partial | #223 (P0: compound revocation + restart + stale UI) |
| PERM-05 | non_mahram_or_outside_audience / verified_account | Redacted/403 per D-047/D-060; unauthorized PUT privacy-defaults returns 403 and persists 0 DB changes | SC-D1F1F8DA — Reviewer denied 403, protected name absent, no recorded vote, request remains pending. Does not cover family-default write denial. | insufficient_negative_assertions | #223, #225 (family-privacy.test.ts has 0 negative assertions) |
| PERM-06 | member_or_single_treasurer_or_moderator / verified_with_or_without_step_up | 403/409 unless dual-approved (or deployment explicitly permits FUND_SINGLE_APPROVAL) + step-up; off-profile safely disabled; export redacted | SC-0931AA85 — Ordinary user gets 403, single approval is refused unless permitted, policy stays scoped and append-only. Off profile and export remain open. | partial | #225 (P0: off/dual/single deployment matrix & export redaction) |
| PERM-07 | ordinary_member_or_stale_moderator / verified_account | 403 unauthorized / 409 stale plan hash; rollback preserves kept>0 protected records and persists audit trail | SC-CA30F66E — Founding rollback asks for confirmation and preserves registered person and paternal ancestors. Ordinary rollback with protected aid/fund remains open.; SC-B6727C81 — Import duplicate search does not leak across verified family scope. | partial | #224 (P0: ordinary rollback kept>0 + protected aid/fund refs) |
