# Security review of PR #21 (2026-11-13)

An independent review of the branch `ccr-6c715840-i5ltb0`: code reading, exploit tests over HTTP on a throwaway database, and `pnpm audit --prod`. Each finding below lists its status after the fixes in the same branch. Regression tests are named.

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Critical | **Account takeover through a relative's recovery link.** Any relative could issue it; the only check is the father's name, which relatives see. The attacker then changed the password without knowing the old one. | **Fixed by D-092.** Relatives' recovery links are removed; a member who saved his sign-in recovers only through his own email or Google, and a password change needs the current password (`recovery.test.ts`). |
| 2 | High | **Taking an unregistered relative's place** by inviting him and opening the link oneself; fake accounts can then vote in claims and confirmations. | **Accepted with a remedy (D-092).** The father's name stays the check (owner's choice). A member joins for good only once he saves a sign-in; before that a relative can re-invite him. If someone else opened and saved his invitation, a relative reports «هذا الحساب ليس له» to the super admin, who detaches the account (`recovery.test.ts`). |
| 3 | High | Imports reused any family group with the same name, so an outsider's group could receive another family's people, which let him moderate or edit that family's page. | **Fixed.** Groups are reused only inside the uploader's own family (`imports.test.ts` «import groups stay inside one family»). |
| 4 | Medium | The family (component) id changed on every relation change, so posts, the fund and family links disappeared. | **Fixed.** Ids are stable; merges re-point stored references (`kinship.test.ts` «a family keeps its id»). |
| 5 | Medium | Rate limits could be bypassed with parallel requests. | **Fixed.** Atomic consume under an advisory lock: 20 parallel guesses → 5 checked (`auth.test.ts`). `TRUST_PROXY` sees real client IPs. |
| 6 | Medium | Push subscriptions accepted any https endpoint (server-side requests to internal hosts), and an endpoint could be rebound to another account. | **Fixed.** Push-service hosts only; no rebinding (`push.test.ts`). |
| 7 | Medium | Concurrent disbursements could overdraw; anyone could be named second approver. | **Fixed.** The fund row is locked, and the balance is checked inside the transaction. The second approver must hold a fund role (`ihsan.test.ts`). |
| 8 | Low | The import upload read 50 MB before the member and limit checks. | **Fixed.** Checks run before the body is read. |
| 9 | Low | News about a person ignored blocks between that person and the viewer. | **Fixed.** |
| 10 | Low | A referrer saw the status timeline of another person's help request. | **Fixed.** He sees only received or withdrawn (`ihsan.test.ts`). |
| 11 | Low | `POST /api/join/match` reveals whether a name and father's name exist in a family. | **Accepted by design** (UX-SPEC §8.2), rate-limited per IP. |
| 12 | Low | Sessions lasted 400 days with no idle expiry; the admin step-up had no limit. | **Fixed.** Sessions expire after 90 days unused; step-up allows 5 per 15 min. |
| 13 | Low | CSRF from same-site subdomains. | **Fixed.** The origin guard refuses other origins (`config.test.ts`). |
| — | High (audit) | `path-to-regexp` and `multer` advisories through NestJS 11.1.3. | **Fixed.** NestJS 11.2.10; `pnpm audit --prod` reports no known vulnerabilities. |

Checked with nothing found: SQL injection (all interpolations are constants or whitelisted), regex from data (escaped), AES-GCM use (random 12-byte IV, 32-byte key), tokens (256-bit, hashed, single use), Google OAuth (state cookie, PKCE, nonce, fixed redirects), login timing, photo type sniffing, policy checks on tree, search, profile, elders and photo, ownership checks, row locks on votes, confirmations and consent, the push worker's lock.

## Owner's decision (D-092, 2026-11-13)

The owner chose a simple model: the invitation is opened with the father's name; saving a sign-in (email or Google) is optional but is what makes the account the member's for good; recovery is by email or Google only; a relative can re-invite someone who never saved a sign-in; a wrongly taken account is reported to the super admin, who detaches it. The options considered (a second confirmation, a phone code, accepting the risk) are no longer needed.
