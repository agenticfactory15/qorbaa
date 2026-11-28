# Qurba in the app stores: readiness review (2026-11-24)

The owner asked: «بعد أن قمنا بتطوير تطبيق جوال سنضعه في المتجر … قيّم لي إن كان لديك ملاحظات عليه». This page answers him: what is ready, what blocks publishing, and what to do first, in order. It reviews the web app (`apps/web`) as it would ship inside a store wrapper. Every finding was measured on this branch with synthetic data (D-057) unless it says otherwise. Nothing was tested on a real phone. Real-phone checks are still Spike C.

## 1. Summary

Qurba is a well-built installable web app (PWA). It is close to a good Google Play release and further from an App Store release. In short:

- **Google Play: feasible soon.** Wrap the site as a Trusted Web Activity (TWA, made with Bubblewrap). Google allows this and the app keeps working exactly as it does in Chrome. Blockers: a public privacy policy page, a way to request account deletion from the web, Digital Asset Links on the server, store assets, and the Play testing period.
- **App Store: needs more work and one owner decision.** Apple rejects apps that are "just a website" (guideline 4.2). It also requires **Sign in with Apple** whenever Google sign-in is offered (4.8), an in-app way to **delete the account** (5.1.1(v)), and native push, because Web Push does not work inside a wrapped app. D-040 already chose **Capacitor** for this.
- **Done in this round** (branch `wip/h-polish`): a launch screen, page transitions, touch feedback, iPhone launch images, a maskable Android icon, manifest id, scope and shortcuts, offline start, a Google button that follows Google's guidelines, and the fix for broken and overlapping labels.

## 2. What was done in this round

| Item | What it is now | Where |
|---|---|---|
| Broken words in labels | The owner saw broken words. Measured at 360/390 px with normal and doubled text: at large text sizes the five names in the bottom bar ran into each other and off the screen. Also, `overflow-wrap: anywhere` let labels in rows break in the middle of a word. Now the bar gives each tab an equal place and, when the names no longer fit, keeps the icons and reads the names aloud. `anywhere` is gone (normal word wrapping, with a break only for a single word wider than the line). | `src/styles/app.css` (end), `TextIntegrity.test.ts` |
| Launch screen | Android: built from the manifest (paper background, icon, name). iPhone: 10 launch images made from the logo and tokens for the common iPhone sizes (SE to 16 Pro Max). Inside the installed app, on the first open of a session, the logo «دوائر القُربى» draws its rings for about 0.65 s and fades out once the page is ready. With reduced motion it has no animation and no wait. In a normal browser tab (WhatsApp links) there is no launch screen. | `index.html`, `public/launch.js`, `src/frame/launch.ts`, `scripts/make-launch-images.mjs`, `public/splash/` |
| Moving between pages | The browser's own view transition between pages (Chrome/Edge, Safari 18.2+): the old page fades and the new one rises 8 px. The top and bottom bars stay still. Other browsers simply open the page. Off with reduced motion. | `app.css` |
| Touch feedback | Pressed buttons and rows sink slightly; no grey flash on tap; bars and buttons are not selected by a long press; scrolling inside sheets and sideways rows no longer moves the page behind them; the top bar clears the iPhone status bar. | `app.css` |
| Manifest | `id`, `scope`, categories, a **maskable** 512 px icon (the Android icon shape no longer cuts the logo), and long-press shortcuts to الشجرة · الإشعارات · الإحسان. | `public/manifest.webmanifest` |
| Offline start | **Was broken.** The service worker kept only the start page, so an installed app opened offline showed a blank screen. Now the built scripts, styles and fonts are kept after first use (named by content, never stale) and the app opens offline with an honest «تعذّر الاتصال». Family data (`/api/`) is never cached on the phone. Previously a failed API call could receive the start page's HTML; now it simply fails. | `public/sw.js` (tested in Chromium with the built app) |
| Google button | Google's standard button: white with a grey border (dark variant on the dark theme), the full-colour «G», and Google's Arabic labels «تسجيل الدخول باستخدام Google» or «المتابعة باستخدام Google». | `src/auth/GoogleButton.tsx`, `google-button.css`; the design check allows Google's colours in these two files only |

## 3. Blockers before submitting (do these first)

### P0: both stores

1. **A public privacy policy page** with a fixed address (for example `qorbaa.com/policy`), in Arabic and English, readable without signing in. Both stores require the address in the listing, and the app should link to it from the welcome page and «حسابي». Today `/privacy` is the member's privacy *settings*, not a policy. Content: what is collected (names, lineage, phone, city, photos, posts), where it is stored (KSA, D-041), who sees what (D-046, D-101, D-154), analytics (PostHog, D-098), push services outside KSA carrying no personal content (D-055), retention, and how to ask for a copy or deletion. **Needs the owner and a legal review.**
2. **Terms of use** with a clear rule against abusive content. Both stores require this for apps where people post content (feed, comments, messages). Reporting («إبلاغ») and blocking («حظر») already exist and are what the stores look for.
3. **Account deletion.** Google Play requires a web page where a person can ask to delete the account and its data. Apple requires a way to start deletion inside the app. Today the only path is «طلب يتعلق ببياناتي» in feedback, answered by the admin. Proposal: a «احذف حسابي» row in «حسابي» that explains what is deleted and what stays (lineage records other relatives depend on stay as an unregistered person, D-042), asks for confirmation, and files the request with a deadline. **Needs a decision** (what stays in the tree after deletion).
4. **Store listing assets.** Play: 512 px icon (ready: `qurba-512.png`), feature graphic 1024×500, at least 2 phone screenshots. App Store: 6.9″ screenshots (1320×2868) and 6.5″, plus iPad screenshots if iPad is supported. Make screenshots from **synthetic data only** (the seed in `services/api/src/dev/seed-demo.ts`), never real families (D-057).
5. **Content rating questionnaire and data-safety / privacy-label forms.** Answer from the privacy policy. Analytics and the optional phone and city must be declared.

### P0: Google Play (TWA)

6. **Digital Asset Links**: serve `/.well-known/assetlinks.json` from qorbaa.com with the app's signing key fingerprint. Without it the TWA shows a browser address bar. This is a server change (D-090: the owner's side), and the file must be served as JSON without the site protection.
7. **Play testing rule**: a new personal developer account must run a closed test with at least 12 testers for 14 days before production. An organisation account (needs a D-U-N-S number) avoids this. **Owner decision: personal or organisation account.**
8. Build with Bubblewrap from `manifest.webmanifest` (name, colours, maskable icon and shortcuts are now in it). Keep the signing key in the owner's safe place, never in the repository.

### P0: App Store (Capacitor, D-040)

9. **Sign in with Apple** must be offered beside Google (guideline 4.8). This is new server work (an OIDC flow like Google's) and a new decision.
10. **Push**: Web Push does not reach an app wrapped in a WebView. Native push (APNs on iPhone, FCM on Android) is needed, and both services are outside KSA. They would carry only the content-free «لديك إشعار جديد» (D-055), but this still needs the review that D-041/D-056 ask for.
11. **Google sign-in inside the wrapper**: Google blocks sign-in inside embedded WebViews. The wrapper must open Google in the system browser (ASWebAuthenticationSession / Custom Tabs) and come back to the app. A TWA does not have this problem.
12. **"More than a website" (4.2)**: Apple wants app-like value. Qurba has it (tree, games, notifications, home-screen shortcuts), but the review goes better with native push, sharing to WhatsApp through the native share sheet, and the photo picker through the native camera and library.

## 4. Should do soon (P1)

- **Universal links / App Links** for invitation addresses (`/i/…`, `/f/…`, `/join/…`, `/g/…`) so a WhatsApp link opens the installed app. Android: the same `assetlinks.json`. iPhone: `/.well-known/apple-app-site-association`.
- **Script size**: one script of 790 KB (223 KB compressed) plus 97 KB of CSS loads on every page, including the welcome and invitation pages. Split it by route (games, Ihsan, import, admin console and print loaded on demand). On a slow phone network this is the largest delay before the first screen.
- **Every tap loads a whole page.** Navigation uses plain links, so every page change reloads the app and asks the server for the session again. The view transitions hide much of this. Moving to client-side navigation inside the frame (no reload) would make the app feel native. It is a larger change across all screens, so it belongs in a planned round.
- **Placeholders instead of «لحظة…»**: on the home feed, the tree and Ihsan, shapes of the content to come feel faster than a word. Those screens were being changed by other work in this round, so this was not done here.
- **Accessibility findings (axe)**, on the home page, Ihsan and the tree (not caused by this round): `<main role="tabpanel">` is not allowed (`aria-allowed-role`, which also removes the page's main landmark), and the tree's tab points to a panel id that does not exist (`aria-valid-attr-value`). Fix in `Feed.tsx`, `Ihsan.tsx`, `TreeScreen.tsx`, `Games.tsx`: keep `<main>` and put `role="tabpanel"` on a `<div>` inside it with the matching `id`.
- **Large text**: at doubled text on a 360 px phone, page titles, the tree's «شخص واحد · رسم · قائمة» switch and some game rows are tight (measured, not broken). Review them with the screen owners at 200 % system text.
- **Offline**: pages opened offline say «تعذّر الاتصال». A small offline page explaining what works without a connection (nothing yet: data is never stored on the phone, on purpose) would be clearer than a per-screen error.

## 5. Later (P2)

- Store screenshots in the manifest (`screenshots`) for Android's richer install sheet.
- iPad layout check (the drawn tree already uses the large-screen layout from 900 px).
- Dark-theme launch images for iPhone, if the dark theme becomes the default for people whose phone uses dark mode (today the app is light unless the member chooses dark).
- An «about» page with the version, the privacy policy, terms and contact. Reviewers look for it.

## 6. What the owner needs to decide or provide

1. Personal or organisation developer accounts (Google Play testing rule; Apple: the organisation needs a D-U-N-S number).
2. Privacy policy and terms text, reviewed by a lawyer.
3. What account deletion keeps in the tree (the lineage others depend on).
4. Whether to publish on the App Store now (it needs Sign in with Apple and native push, with push services outside KSA) or start with Google Play only.
5. The signing keys and store accounts stay with the owner (D-090); Claude prepares the files.
