# KPF customer app (React Native, JavaScript only)

Created from the official `@react-native-community/template` 0.88.2 with `@react-native-community/cli` 21.1.1 (`init --skip-install`).
That template is TypeScript-only, so it was converted by hand: `App.tsx` became `App.js`, the test became `.js`, `tsconfig.json` was deleted, and `typescript`, `@react-native/typescript-config` and every `@types/*` package were removed from `package.json`. The repo's `npm run policy:js-only` fails the build if any of them come back.

This package is NOT part of the root npm workspaces (React Native and hoisted `node_modules` do not mix well). Install and run it from this folder:

    npm ci
    npm run lint
    npm test
    npm run bundle:android   # Metro bundle, proves the JS compiles
    npm run bundle:ios

## Release build for Android
Do this on a computer with the Android SDK and JDK 17 or newer.

1. `npm ci` in this folder.
2. Create the upload key once (the command is in `release.env.example`). Keep the file and its passwords outside the repository and back them up.
3. Copy `release.env.example` to `release.env` and fill it in. `KPF_API_BASE_URL` is `https://kunalpoultryfarms.in/api/v1`.
4. `node scripts/build-release.js`. It refuses to start if a value is missing, and prints where the `.aab` (Google Play) and `.apk` (direct install) are.

### Signed build on GitHub (no Android tools needed on your computer)
`.github/workflows/app-release.yml` does the same on GitHub's machines. Once, in the repository: Settings, "Secrets and variables", "Actions".

| Kind | Name | Value |
|---|---|---|
| Secret | `KPF_UPLOAD_KEYSTORE_BASE64` | the key file as text: `base64 -w0 kpf-upload.jks` (macOS: `base64 -i kpf-upload.jks`) |
| Secret | `KPF_UPLOAD_STORE_PASSWORD` | the key file's password |
| Secret | `KPF_UPLOAD_KEY_ALIAS` | `upload` |
| Secret | `KPF_UPLOAD_KEY_PASSWORD` | the key's password |
| Variable | `KPF_API_BASE_URL` | `https://kunalpoultryfarms.in/api/v1` |
| Variable | `KPF_APP_VERSION` | for example `1.0.0` |
| Variable | `KPF_VERSION_CODE` | a whole number |

Then create a tag whose name begins with `app-v` (for example `app-v1.0.0`) on the branch to be released: on GitHub, "Releases", "Draft a new release". When the run named "app release" under "Actions" has finished, download the `.apk` and `.aab` from the bottom of its page; they are kept for 30 days. While the repository is public, any signed-in GitHub user can download them too.

You still create the key yourself (step 2) and keep the only copy of it safe: without it you cannot publish an update.

The app is **not** published on Google Play (owner, 23 December 2026): customers install the `.apk` from your own site (`deploy/RUNBOOK.md`, "Give customers the Android app"). Ignore the `.aab`. Raise `KPF_VERSION_CODE` by one for every new version and always sign with the same key. The launcher icon is an interim one until a logo is supplied; `store/play-icon-512.png` is only needed if the app is ever published on Play.

## iPhone
CI builds the app for a simulated iPhone, opens it and reads the first screen (`.github/workflows/ios.yml`, `scripts/ios-smoke.sh`). Giving it to customers needs the owner's Apple Developer account, a Mac with Xcode (or a signing set-up on GitHub, not built), and Apple's review. Before archiving, put the server address in `src/release-config.json` (`scripts/build-release.js` does this for Android only). iPhone only, iOS 15.1 or newer; no push messages.

## What has and has not been verified
- Jest, ESLint and the Android and iOS Metro bundles run in CI (job `mobile`).
- CI (job `android`) runs `scripts/build-release.js` with a throwaway key and checks the signature (passed, run 51237336489).
- CI also installs that build on an Android 14 emulator and opens the welcome, sign-up and sign-in screens, in English, Hindi and dark mode (`scripts/device-smoke.mjs`; passed in run 51258692641). The screenshots are attached to the run as `app-screens`.
- NOT verified: a release signed with your real upload key, the `app release` workflow with your secrets, any run on a real phone, payment on a device, and anything on a real iPhone. CI runs the app signed in on an emulator up to an approved order (`scripts/device-journey.mjs`).
- Jest replaces `react-native-keychain`, `@react-native-async-storage/async-storage` and `react-native-image-picker` with in-memory versions (`jest/`), so storage and the photo picker on a real device are not tested.

## What is built
- Screens M01 to M16, M20, M21 and M23 to M25 of `04_design_reference/mobile_screens/`.
- M17 to M19: online payment (Razorpay's own window, `react-native-razorpay`), the result checked with the server, and cash confirmation. The payment window has only been exercised against a stand-in in tests: it needs real test keys and a phone.
- M22: the order page offers its GST invoice as a PDF, in English or Hindi, opened in the phone's viewer (`react-native-blob-util`). Not yet tried on a real phone.
- Push messages (Android): an approved customer who allows notifications is registered with the server, and tapping a message opens its order, ticket or complaint (`src/push/`). They work only in a build that has the owner's `android/app/google-services.json` (`deploy/RUNBOOK.md`, "Push messages"). Not yet tried with a real Firebase project or a phone. iOS has no push.
- English and Hindi, light and dark. Noto Sans and Noto Sans Devanagari are bundled for Android and iOS.

## Open items
- `com.kunalpoultryfarms.customer` is the Android applicationId and iOS bundle id (D-0046). Once customers have installed the app it cannot change without everyone installing afresh. Ownership of the `kunalpoultryfarms.in` domain it is derived from is not verified. Change it only before the first copy is handed out.
- `android/app/debug.keystore` is the public React Native debug key shipped by the template. Never commit a release keystore.
- `src/release-config.json` is committed with no server address, so a development or test build never reaches the live server (`https://kunalpoultryfarms.in/api/v1`). A build made without `scripts/build-release.js` says it is not connected to a server and makes no network call.
