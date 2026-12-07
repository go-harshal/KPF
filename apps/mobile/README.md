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
- Verified (2026-12-07): Jest, ESLint, Metro bundles for Android and iOS.
- NOT verified: native Android build (needs the Android SDK, not present in the build environment), native iOS build (needs macOS and Xcode), any device or emulator run.

## Open items
- `com.kunalpoultryfarms.customer` is the Android applicationId and iOS bundle id (D-0046, chosen under owner delegation). It is permanent once the first Play or App Store Connect record exists. Ownership of the `kunalpoultryfarms.in` domain it is derived from is not verified. Change it only before the first store upload.
- `android/app/debug.keystore` is the public React Native debug key shipped by the template. Never commit a release keystore.
- The screen is a scaffold. Screens M01 to M25 are not started.
