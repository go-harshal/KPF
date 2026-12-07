---
name: kpf-react-native
description: Use for React Native mobile app implementation, mobile navigation, forms, secure storage, localization, native integrations, Android/iOS compatibility, accessibility and tests.
---

# KPF React Native

- JavaScript only. No TypeScript, `.ts`, `.tsx`, generated TypeScript, or TS-only native module examples in committed app code.
- Confirm selected React Native workflow and version from the approved blueprint/project decision before scaffolding. Recheck Active stable release and OS/store policy at implementation freeze.
- Keep presentation, domain state, API client and secure storage separated. No price, discount, tax, approval or stock logic may be authoritative on device.
- Securely store refresh/session credentials using platform secure storage (Keychain/Android Keystore-backed solution). Never store tokens in AsyncStorage or logs.
- Use HTTPS, safe certificate validation, least-privilege permissions and deep-link allowlisting. Do not disable TLS/certificate checks in release builds.
- Implement email verification and password login/reset; no mobile OTP or OTP login per PRD. Management MFA is implemented in web/admin path.
- Implement the 25 `M01–M25` screens by screen ID; read only active screen SVGs. Handle pending/not-activated state exactly; don't unlock catalogue/orders for pending users.
- Localize every UI string; use Noto Sans and Noto Sans Devanagari; test Hindi layout/glyphs, RTL not required for Hindi, and persistence of selected language.
- Support accessible labels, scalable text, safe areas, keyboard handling, focus behavior and reduced motion.
- Test API failures, token expiry, offline/network loss (without offline order creation), repeated checkout taps, duplicate payment deep links, stale prices, and app resume after payment.
