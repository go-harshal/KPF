// Email text, English and Hindi. DRAFT WORDING: written by me for the owner's approval before launch (the Blueprint says templates
// must be approved before testing with real recipients; the owner approved "all the suggestions" on 2026-12-08 18:25 IST, which
// covers drafting, not final wording). A native Hindi reader should review the Hindi text. Plain text only, no tracking.
// The company legal name, address and grievance contact are NOT in these texts: they are not supplied yet (OPEN-15) and are
// not guessed. Never put a password in an email.
const BRAND = 'Kunal Poultry Farms';

const T = {
  verify_email: {
    en: {
      subject: `${BRAND}: confirm your email address`,
      body: ({ link, expiresText }) =>
        `Hello,\n\nPlease confirm your email address to finish registering with ${BRAND}.\n\n${link}\n\nThis link works once and expires in ${expiresText}. After you confirm, your account goes to our team for approval. You will be told when it is approved.\n\nIf you did not register, ignore this message; nothing will happen.\n`,
    },
    hi: {
      subject: `${BRAND}: अपना ईमेल पता सत्यापित करें`,
      body: ({ link, expiresText }) =>
        `नमस्कार,\n\n${BRAND} में पंजीकरण पूरा करने के लिए कृपया अपना ईमेल पता सत्यापित करें।\n\n${link}\n\nयह लिंक केवल एक बार काम करता है और ${expiresText} में समाप्त हो जाता है। सत्यापन के बाद आपका खाता हमारी टीम की स्वीकृति के लिए जाएगा। स्वीकृति होने पर आपको सूचित किया जाएगा।\n\nयदि आपने पंजीकरण नहीं किया है तो इस संदेश को अनदेखा करें; कुछ नहीं होगा।\n`,
    },
  },
  details_in_use: {
    en: {
      subject: `${BRAND}: this email address or mobile number is already registered`,
      body: () =>
        `Hello,\n\nSomeone tried to register with this email address or with a mobile number that already belongs to an account at ${BRAND}, so no new account was created.\n\nIf this was you, sign in with your existing account, or use "Forgot password" if you cannot remember it. If it was not you, ignore this message.\n`,
    },
    hi: {
      subject: `${BRAND}: यह ईमेल पता या मोबाइल नंबर पहले से पंजीकृत है`,
      body: () =>
        `नमस्कार,\n\nकिसी ने इस ईमेल पते से, या ऐसे मोबाइल नंबर से पंजीकरण का प्रयास किया जो ${BRAND} में पहले से किसी खाते का है, इसलिए नया खाता नहीं बनाया गया।\n\nयदि यह आप थे, तो अपने मौजूदा खाते से साइन इन करें, या पासवर्ड याद न होने पर "पासवर्ड भूल गए" का उपयोग करें। यदि यह आप नहीं थे, तो इस संदेश को अनदेखा करें।\n`,
    },
  },
  password_reset: {
    en: {
      subject: `${BRAND}: reset your password`,
      body: ({ link, expiresText }) =>
        `Hello,\n\nWe received a request to reset your ${BRAND} password.\n\n${link}\n\nThis link works once and expires in ${expiresText}. For your safety, resetting signs you out of every device.\n\nIf you did not ask for this, ignore this message; your password stays the same.\n`,
    },
    hi: {
      subject: `${BRAND}: अपना पासवर्ड रीसेट करें`,
      body: ({ link, expiresText }) =>
        `नमस्कार,\n\nहमें आपके ${BRAND} पासवर्ड को रीसेट करने का अनुरोध मिला है।\n\n${link}\n\nयह लिंक केवल एक बार काम करता है और ${expiresText} में समाप्त हो जाता है। आपकी सुरक्षा के लिए, रीसेट करने पर आप सभी उपकरणों से साइन आउट हो जाएँगे।\n\nयदि आपने यह अनुरोध नहीं किया है, तो इस संदेश को अनदेखा करें; आपका पासवर्ड वैसा ही रहेगा।\n`,
    },
  },
};

export const TEMPLATE_NAMES = Object.freeze(Object.keys(T));

export function humanDuration(minutes, locale) {
  if (minutes % 1440 === 0) {
    const d = minutes / 1440;
    return locale === 'hi' ? `${d} दिन` : `${d} day${d === 1 ? '' : 's'}`;
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return locale === 'hi' ? `${h} घंटे` : `${h} hour${h === 1 ? '' : 's'}`;
  }
  return locale === 'hi' ? `${minutes} मिनट` : `${minutes} minutes`;
}

export function render(template, locale, payload = {}) {
  const t = T[template]?.[locale === 'hi' ? 'hi' : 'en'];
  if (!t) throw new Error(`unknown email template ${template}`);
  return { subject: t.subject, text: t.body(payload) };
}
