# Toolchain Verification (checked 2026-12-07, web search; no versions are pinned by this document)
| Item | Finding | Confidence |
|---|---|---|
| React Native | 0.88.x Active; npm latest 0.88.1; engines ^22.13 \|\| ^24.3 \|\| >=26 | Checked |
| Node.js | 26, 24, 22 are LTS lines; 27 is Alpha. Node 22 end-of-life date **not confirmed** | Partly |
| Next.js | 16.5.0 | Checked |
| Express | 5.3.0 | Checked |
| MongoDB Node driver | 7.10.0, needs Node >=20.19 | Checked |
| razorpay (npm) | 2.9.8 | Checked |
| Spectral CLI | 6.17.1 (installed and run here) | Run |
| yaml | 2.9.1 (installed and run here) | Run |
Candidate production Node: 24 or 26 — decide at dependency freeze.
**Unverified:** Play target API 36 requirement; RN/Next/Mongo/AGP/Xcode compatibility matrix; whether a JS-only RN template is viable without friction; MongoDB server version and managed-service choice.
Local runtime in this session is Node 22.23.5, which satisfies the repo's `>=22.13.0` engine but is not a decision about production.

## Update 2026-12-07 (late): scaffold verification
| Item | Finding | Confidence |
|---|---|---|
| React Native | 0.88.2 used (template package @react-native-community/template 0.88.2, CLI 21.1.1, react 19.3.0, engines node >=22.11) | Run |
| RN official template language | **TypeScript-only.** No JavaScript template is offered. The JS app is a hand conversion (D-0044) | Run (inspected the template package) |
| JS-only RN app | ESLint, Jest (1 test) and Metro bundles for Android and iOS succeed; evidence/M3/mobile-ci.txt | Run |
| Native builds | Gradle (Android) and Xcode (iOS) NOT run: no Android SDK or macOS here | Not verified |
| Next.js | 16.5.1 with react 19.3.1; `next build` succeeds. Next writes generated .ts helper files to the git-ignored `.next/types`; they are build output and not committed | Run |
| Node | Tested on 22.23.5 only; Node 24 untested (D-0047) | Run |

Earlier row "whether a JS-only RN template is viable" is now answered for the JS layer only; the native layer remains unverified.

