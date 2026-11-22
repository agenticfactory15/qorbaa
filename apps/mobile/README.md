# Qurba store expansion

This is the shared Android and iOS foundation for [#110](https://github.com/agenticfactory15/qorbaa/issues/110) and [D-167](../../docs/product/DECISIONS.md). Google Play is the first public store release. Test iOS during shared development, then prepare its public release after Android.

The Capacitor projects package the member interface from `apps/web/mobile-dist`. The regular web build writes to `apps/web/dist`. Use Node 22 or later and the workspace pnpm version. Android requires JDK 21 and Android SDK 36. iOS uses Swift Package Manager and requires macOS with Xcode 26 or later for compilation.

```sh
pnpm install --frozen-lockfile
pnpm --filter @qurba/mobile sync:android
pnpm --filter @qurba/mobile sync:ios
```

Open the Android project in Android Studio and `ios/App/App.xcodeproj` in Xcode. The preview identifier `com.qorbaa.members.preview` is temporary. The Android debug APK and iOS simulator app are for shell checks with synthetic data. Review the title, bundled assets, Arabic layout, and navigation in each WebView.

## Before a member pilot

- Prove the client-to-API session contract on both platforms against a test instance. Check email, external Google OAuth, recovery, expiry, logout and account switching, including an inbound link through sign-in.
- Verify Android App Links and iOS Universal Links using the approved application identifiers, signing fingerprints and domains. Cover WhatsApp, news links and QR codes with and without the app.
- Verify native notifications, preference handling and registration cleanup, and use the web and PWA regressions as a release gate. Test downloads, sharing, keyboard, navigation and the large tree on real phones.
- Complete account deletion and privacy disclosures, agree on final package IDs and store accounts, and keep release signing and submission separate from preview builds.
