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

## Android notification permission (#212)

Android 13 and newer requests system permission on the first focused frame
before sign-in, independently of Firebase. The AndroidX result completes the
one-time request, including dismissal. An upgrade with the 1.3.1 request marker
keeps that attempt rather than trying again automatically. When permission is
off after a prior attempt or denial, the app offers to continue or open this
app's Android notification settings. Verify clean installation, upgrades from
1.3 and 1.3.1, allow, deny, dismissal, rotation, relaunch and return from
Settings on Android 13+, and verify no runtime prompt on Android 12.

## Device acceptance for Bdrbot

Run **Android device acceptance** on the candidate commit. Pull requests touching
the app run KVM-backed API 32 and 33 tests and upload logs, screenshots, commit
and APK hashes. The isolated build has no API origin or Firebase configuration.
The check **Qorbaa Android device acceptance** must pass before approving a
mobile candidate. For release acceptance, also dispatch with `test_lab` on the
same revision (virtual and physical, in separate runs). Record the run URLs and
evidence hashes in the release issue. JVM or browser checks cannot replace this.

Test Lab requires an administrator to authorize the GitHub environment
`qorbaa-test-lab` for an OIDC provider and a least-privilege service account,
set `QORBAA_TEST_LAB_WIF_PROVIDER`, `QORBAA_TEST_LAB_SERVICE_ACCOUNT`,
`QORBAA_TEST_LAB_VIRTUAL_MODEL` and `QORBAA_TEST_LAB_PHYSICAL_MODEL`, and enable
the required Test Lab APIs on the unbilled `qorbaa` project. The workflow fails
closed unless it can confirm billing is disabled. Test Lab enforces the project
quota. There are no retries and each dispatch requests one device only.
