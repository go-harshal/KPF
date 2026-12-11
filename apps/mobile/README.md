# KPF customer app (React Native, JavaScript only)

Created from the official `@react-native-community/template` 0.88.2 with `@react-native-community/cli` 21.1.1 (`init --skip-install`).
That template is TypeScript-only, so it was converted by hand: `App.tsx` became `App.js`, the test became `.js`, `tsconfig.json` was deleted, and `typescript`, `@react-native/typescript-config` and every `@types/*` package were removed from `package.json`. The repo's `npm run policy:js-only` fails the build if any of them come back.

This package is NOT part of the root npm workspaces (React Native and hoisted `node_modules` do not mix well). Install and run it from this folder:

    npm ci
    npm run lint
    npm test
    npm run bundle:android   # Metro bundle, proves the JS compiles
    npm run bundle:ios

## What has and has not been verified
- Verified (2026-12-11): Jest (62 tests), ESLint, Metro bundles for Android and iOS. Run the same commands in CI (job `mobile`).
- NOT verified: native Android build (needs the Android SDK, not present in the build environment), native iOS build (needs macOS and Xcode), any device or emulator run.

## Open items
- `com.kunalpoultryfarms.customer` is the Android applicationId and iOS bundle id (D-0046, chosen under owner delegation). It is permanent once the first Play or App Store Connect record exists. Ownership of the `kunalpoultryfarms.in` domain it is derived from is not verified. Change it only before the first store upload.
- `android/app/debug.keystore` is the public React Native debug key shipped by the template. Never commit a release keystore.
- Built: M01 to M08 (start-up, welcome, sign-up, verify email, account status, sign-in, password reset). Not started: M09 to M25. See D-0163 for the choices and the deliberate design deviations.
- `src/config.js` has `API_BASE_URL = null` because no server domain exists yet (OPEN-19). Until it is set the app shows 'not connected to a server' and makes no network call. Plain http is accepted only in a development build.
- Noto Sans and Noto Sans Devanagari are not bundled yet; the platform font is used (deviation from the PRD font rule, D-0163).
- Jest replaces `react-native-keychain` and `@react-native-async-storage/async-storage` with in-memory versions (`jest/`), so storage on a real device is not tested.
