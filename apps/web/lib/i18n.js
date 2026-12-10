// Strings for the sign-in screen and portal shell, English and Hindi (PRD: both languages). The Hindi text was drafted by Claude and has
// NOT been reviewed by a Hindi speaker; the owner must review it before sign-off (D-0143). Keep keys identical in both languages.
export const LANGUAGES = ['en', 'hi'];
export const LANG_COOKIE = 'kpf_lang';

export const messages = {
  en: {
    appName: 'KPF Management Portal',
    signInTitle: 'Sign in',
    email: 'Email address',
    password: 'Password',
    signIn: 'Sign in',
    signingIn: 'Signing in…',
    mfaTitle: 'Two-step verification',
    mfaHelp: 'Enter the 6-digit code from your authenticator app, or a recovery code.',
    mfaCode: 'Verification code',
    verify: 'Verify',
    verifying: 'Verifying…',
    back: 'Start again',
    language: 'Language',
    theme: 'Theme',
    themeAuto: 'Match device',
    themeLight: 'Light',
    themeDark: 'Dark',
    skip: 'Skip to main content',
    signOut: 'Sign out',
    signedInAs: 'Signed in as',
    role: 'Role',
    portalHome: 'Portal',
    portalNote: 'The management screens are being built. Nothing else is available here yet.',
    setupRequired:
      'Two-step verification must be set up before you can use the portal. The setup screen is not available yet; ask the Super Admin.',
    errInvalid: 'The email address or password is not correct.',
    errMfa: 'That code is not correct or has expired.',
    errRate: 'Too many requests. Wait a minute and try again.',
    errDown: 'The service is not reachable right now. Try again shortly.',
    errGeneric: 'Something went wrong. Try again.',
  },
  hi: {
    appName: 'केपीएफ प्रबंधन पोर्टल',
    signInTitle: 'साइन इन करें',
    email: 'ईमेल पता',
    password: 'पासवर्ड',
    signIn: 'साइन इन करें',
    signingIn: 'साइन इन हो रहा है…',
    mfaTitle: 'दो-चरणीय सत्यापन',
    mfaHelp: 'अपने ऑथेंटिकेटर ऐप का 6 अंकों का कोड या रिकवरी कोड दर्ज करें।',
    mfaCode: 'सत्यापन कोड',
    verify: 'सत्यापित करें',
    verifying: 'सत्यापन हो रहा है…',
    back: 'फिर से शुरू करें',
    language: 'भाषा',
    theme: 'थीम',
    themeAuto: 'डिवाइस के अनुसार',
    themeLight: 'लाइट',
    themeDark: 'डार्क',
    skip: 'मुख्य सामग्री पर जाएँ',
    signOut: 'साइन आउट',
    signedInAs: 'साइन इन किया हुआ',
    role: 'भूमिका',
    portalHome: 'पोर्टल',
    portalNote: 'प्रबंधन स्क्रीन बनाई जा रही हैं। अभी यहाँ और कुछ उपलब्ध नहीं है।',
    setupRequired: 'पोर्टल इस्तेमाल करने से पहले दो-चरणीय सत्यापन सेट करना ज़रूरी है। सेटअप स्क्रीन अभी उपलब्ध नहीं है; सुपर एडमिन से कहें।',
    errInvalid: 'ईमेल पता या पासवर्ड सही नहीं है।',
    errMfa: 'यह कोड सही नहीं है या समाप्त हो चुका है।',
    errRate: 'बहुत अधिक अनुरोध। एक मिनट रुककर फिर कोशिश करें।',
    errDown: 'सेवा अभी उपलब्ध नहीं है। कुछ देर बाद फिर कोशिश करें।',
    errGeneric: 'कुछ गड़बड़ हुई। फिर कोशिश करें।',
  },
};

export const pickLanguage = (value) => (LANGUAGES.includes(value) ? value : 'en');

/** Maps an API problem answer to one of our messages. Wrong email and wrong password get the same text on purpose. */
export function errorKey(status, code) {
  if (status === 429) return 'errRate';
  if (status === 502 || status === 503) return 'errDown';
  if (code === 'MFA_CODE_INVALID') return 'errMfa';
  // A locked account gets the same 401 as a wrong password on purpose, so the screen cannot say which it was.
  if (status === 401 || status === 422 || status === 400) return 'errInvalid';
  return 'errGeneric';
}
