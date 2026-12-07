# Qorbaa Android packaging

This Android package uses the member UI from the same source as the web release.
It does not deploy the site, migrate its database, or enable Firebase on the server.

## Unsigned release verification

Use Node 22, pnpm 10.28, JDK 21 and Android SDK 36. From the workspace root:

```sh
pnpm install --frozen-lockfile
unset QURBA_MOBILE_STAGING_ORIGIN
export QURBA_ANDROID_PRODUCTION=1
pnpm --filter @qurba/mobile sync:android
cd apps/mobile/android
./gradlew :app:bundleRelease
```

For this verification, do not supply Firebase configuration or signing keys.
The candidate package is `com.qorbaa` with API origin `https://qorbaa.com`.
Validate the unsigned AAB with bundletool, check its manifest, packaged origin,
and version code, and record its SHA-256. The version code in source is inherited;
check the Play Console before selecting any upload version. Do not upload this
unsigned build. No new network environment is required for the unsigned check.

Firebase Cloud Messaging remains off until both client and server configuration
are available through approved channels. Native permission is requested only
after the member taps enable. A separate approved device check is required
before any real notification is sent. Never commit client config or signing
material, and keep the Firebase service-account private key on the server.
