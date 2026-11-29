# Qurba store expansion

This is the shared Android and iOS foundation for [#110](https://github.com/agenticfactory15/qorbaa/issues/110) and [D-167](../../docs/product/DECISIONS.md). Google Play is the first public store release. Test iOS during shared development, then prepare its public release after Android.

The Capacitor projects package the member interface from `apps/web/mobile-dist`. The regular web build writes to `apps/web/dist`. Use Node 22 or later and the workspace pnpm version. Android requires JDK 21 and Android SDK 36. iOS uses Swift Package Manager and requires macOS with Xcode 26 or later for compilation.

```sh
pnpm install --frozen-lockfile
pnpm --filter @qurba/mobile sync:android
pnpm --filter @qurba/mobile sync:ios
```

Open the Android project in Android Studio and `ios/App/App.xcodeproj` in Xcode. The preview identifier `com.qorbaa.members.preview` is temporary. The Android debug APK and iOS simulator app are for shell checks with synthetic data. Review the title, bundled assets, Arabic layout, and navigation in each WebView.

## Synthetic staging

Set `QURBA_MOBILE_STAGING_ORIGIN` to the dedicated HTTPS origin of a Qurba test deployment with synthetic data, then run the sync commands again with that environment value. Set the deployment's `APP_ORIGIN` to the same URL so invitations, recovery email and link previews point to staging. The production domain is rejected by the preview config. A preview built without an origin shows its setup state.

Keep the origin set when building Android. For a signed iOS preview, set `QURBA_MOBILE_LINK_HOST` in Xcode to the hostname of that origin. Keep standard Android and Apple domain verification in place. Serve `/.well-known/assetlinks.json` with the preview package and the testing certificate fingerprint. Serve `/.well-known/apple-app-site-association` with the signed preview's Team ID and bundle ID. Limit the iOS association to `/i/*`, `/f/*`, `/join`, `/join/*`, `/reset/*`, `/verify-email/*`, `/post/*` and `/tree/*`. The mobile preview workflow defaults to `https://mobile-test.qorbaa.com` and reads the optional repository variable `QURBA_MOBILE_STAGING_ORIGIN` as an override for both builds. Local builds take the origin from the environment.

The preview sends same-app API requests through the platform HTTPS connection. The system cookie store receives the existing session cookie. The JavaScript bridge carries the request and response bodies and response media type, with redirects disabled. Browser sign-in, cookies, PWA behaviour and API origin checks follow the existing web path.

Test Games with a signed-in synthetic member and wait for the champions request before opening a game. A staging API that still returns weekly rankings leaves the games and workout playable and shows a message in the monthly champions section. To test the monthly standings, deploy a staging version that returns the matching monthly rankings.

For the Android emulator smoke test, set the repository Actions secrets `QURBA_MOBILE_TEST_EMAIL` and `QURBA_MOBILE_TEST_PASSWORD` to a dedicated synthetic member's staging credentials. With both secrets empty, the test tries to register a synthetic member, which uses the staging signup quota.

## Android for Google Play

The first Play internal test uses the production Android bundle and the existing API at `https://qorbaa.com`. Its package ID is `com.qorbaa`, as registered in Play Console. Run from the repository root with JDK 21, Android SDK 36, and the workspace dependencies installed.

```sh
unset QURBA_MOBILE_STAGING_ORIGIN
export QURBA_ANDROID_PRODUCTION=1
pnpm --filter @qurba/mobile sync:android
(cd apps/mobile/android && ./gradlew :app:bundleRelease)
```

The CI artifact `qorbaa-android-production-unsigned` contains the verified unsigned bundle. The Play Console owner signs it with the registered upload key and distributes it to internal testers. For the production Android App Links association on `qorbaa.com`, use the Play app signing certificate fingerprint with `com.qorbaa`. Verify account access, games and WhatsApp links on an enrolled device before promotion.

Android Google sign-in and linking use the existing Google web client and registered HTTPS callback. The member completes Google in the browser, then taps «افتح تطبيق قُربى». The browser gets a short-lived, single-use ticket, and only the app that started the flow can redeem it for its session. Deploy API migration 057 before expecting the Android Google button to appear. Verify both account linking and a fresh sign-in on an Android device.

## Before a member pilot

Android uses Firebase Cloud Messaging (FCM) for system alerts. Register the production Firebase Android app as `com.qorbaa`, download its client `google-services.json`, and set the repository Actions secret `QURBA_ANDROID_FCM_CLIENT_JSON` to its contents. A staging build can use `QURBA_ANDROID_STAGING_FCM_CLIENT_JSON` with the `com.qorbaa.members.preview` Android app registered in Firebase. Locally, the file goes in `apps/mobile/android/app/google-services.json` and Git ignores it. Each API uses its own project's credentials, as described in the [deployment requirements](../../docs/operations/DEPLOYMENT-REQUIREMENTS.md).

For the phone test on Android 13 or later, open the newly installed app and expect the system permission prompt once. Allow it, sign in, then open «التنبيهات» and tap «أرسل تنبيهًا تجريبيًا». If system permission was already set or the Android version has no runtime notification prompt, use «فعّل التنبيهات» from that page. Check the notification tray with the app in the foreground, then try a real synthetic inbox event while it is in the background. Open the alert, sign out, and check that this phone no longer receives alerts for that session. Firebase receives only the device token, a random registration binding and the generic inbox or test destination. The notification text is set on the device. The iOS app still needs its own APNs setup and permission integration.

- On both platforms, verify email sign-in, recovery, logout and restart with a synthetic account. Try a personal and a public family invitation from WhatsApp and return to a protected news or tree link after signing in. Try the same links with the app absent. The deployment owner administers the association files and signing identities.
- Verify the Google browser OAuth handoff on Android, native notifications and registration cleanup, and device handling for downloads, sharing, keyboard, navigation and the large tree. The iOS preview directs members who use only Google to the website. The existing web push channel stays available on the PWA.
- Complete account deletion and privacy disclosures, agree on final package IDs and store accounts, and keep release signing and submission separate from preview builds.
