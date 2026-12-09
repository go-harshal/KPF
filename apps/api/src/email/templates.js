// Email text, English and Hindi. DRAFT WORDING: written by me for the owner's approval before launch (the Blueprint says templates
// must be approved before testing with real recipients; the owner approved "all the suggestions" on 2026-12-08 18:25 IST, which
// covers drafting, not final wording). Hindi: the owner (2026-12-08 19:08 IST) waived a native-reader review and told me to "suggest the
// best you could and proceed", so this wording is my best draft and has NOT been read by a native speaker (PRD 776: an authorised
// editor still approves translations before publication). Terms follow common Indian-app usage: लॉग इन / लॉग आउट, पासवर्ड, ईमेल,
// डिवाइस, लिंक; the brand name stays in Latin letters because no official Devanagari spelling has been given. Plain text only, no tracking.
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
        `नमस्कार,\n\n${BRAND} में पंजीकरण पूरा करने के लिए कृपया अपना ईमेल पता सत्यापित करें।\n\n${link}\n\nइस लिंक का उपयोग केवल एक बार किया जा सकता है। इसे ${expiresText} के भीतर खोलें; उसके बाद यह काम नहीं करेगा। सत्यापन के बाद आपका खाता हमारी टीम को स्वीकृति के लिए भेजा जाएगा। स्वीकृति मिलने पर आपको सूचित किया जाएगा।\n\nयदि आपने पंजीकरण नहीं किया है, तो इस ईमेल को अनदेखा कर दें। कोई बदलाव नहीं होगा।\n`,
    },
  },
  // Sent when a customer opens a Marketing hand-off link (and again if they correct their email address). The draft has no language
  // yet (the customer chooses it when they submit), so ONE bilingual text is used for both locales. No time is quoted because the
  // number would have to be written twice; the link says it expires and the app shows the state.
  handoff_verify_email: (() => {
    const both = {
      subject: `${BRAND}: confirm your email address / अपना ईमेल पता सत्यापित करें`,
      body: ({ link }) =>
        `Hello,\n\nA member of our team started your registration with ${BRAND}. Please confirm that this is your email address by opening the link on the phone where you are completing your registration.\n\n${link}\n\nThis link works once and expires soon. If you did not expect this, ignore this message; nothing will happen.\n\n---\n\nनमस्कार,\n\nहमारी टीम के एक सदस्य ने ${BRAND} में आपका पंजीकरण शुरू किया है। कृपया उसी फ़ोन पर यह लिंक खोलकर पुष्टि करें कि यह आपका ईमेल पता है, जिस पर आप पंजीकरण पूरा कर रहे हैं।\n\n${link}\n\nइस लिंक का उपयोग केवल एक बार किया जा सकता है और यह जल्दी ही समाप्त हो जाता है। यदि आपको इसकी अपेक्षा नहीं थी, तो इस ईमेल को अनदेखा कर दें। कोई बदलाव नहीं होगा।\n`,
    };
    return { en: both, hi: both };
  })(),
  details_in_use: {
    en: {
      subject: `${BRAND}: this email address or mobile number is already registered`,
      body: () =>
        `Hello,\n\nSomeone tried to register with this email address or with a mobile number that already belongs to an account at ${BRAND}, so no new account was created.\n\nIf this was you, sign in with your existing account, or use "Forgot password" if you cannot remember it. If it was not you, ignore this message.\n`,
    },
    hi: {
      subject: `${BRAND}: यह ईमेल पता या मोबाइल नंबर पहले से पंजीकृत है`,
      body: () =>
        `नमस्कार,\n\nइस ईमेल पते से, या ऐसे मोबाइल नंबर से, पंजीकरण का प्रयास हुआ जो ${BRAND} में पहले से किसी खाते से जुड़ा है, इसलिए नया खाता नहीं बनाया गया।\n\nयदि यह प्रयास आपका था, तो अपने मौजूदा खाते से लॉग इन करें। पासवर्ड याद न हो, तो "पासवर्ड भूल गए" का उपयोग करें। यदि यह प्रयास आपका नहीं था, तो इस ईमेल को अनदेखा कर दें।\n`,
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
        `नमस्कार,\n\nहमें आपके ${BRAND} खाते का पासवर्ड रीसेट करने का अनुरोध मिला है।\n\n${link}\n\nइस लिंक का उपयोग केवल एक बार किया जा सकता है। इसे ${expiresText} के भीतर खोलें; उसके बाद यह काम नहीं करेगा। आपकी सुरक्षा के लिए, पासवर्ड रीसेट होते ही आप सभी डिवाइस से लॉग आउट हो जाएँगे।\n\nयदि आपने यह अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा कर दें। आपका पासवर्ड नहीं बदलेगा।\n`,
    },
  },
  grievance_copy: {
    en: {
      subject: `${BRAND}: we have recorded your complaint`,
      body: ({ referenceNumber = '', receivedText = '', title = '', category = '', description = '', resolveByText = '' }) =>
        `Hello,\n\nWe have received and recorded your complaint. This is a copy of it for your records.\n\nReference: ${referenceNumber}\nReceived: ${receivedText}\nSubject: ${title}\nCategory: ${category}\n\nWhat you wrote:\n${description}\n\nWe aim to give you our decision by ${resolveByText}. You can follow its progress in the app under Support.\n\n${BRAND}`,
    },
    hi: {
      subject: `${BRAND}: हमने आपकी शिकायत दर्ज कर ली है`,
      body: ({ referenceNumber = '', receivedText = '', title = '', category = '', description = '', resolveByText = '' }) =>
        `नमस्कार,\n\nहमें आपकी शिकायत मिल गई है और हमने उसे दर्ज कर लिया है। यह आपके रिकॉर्ड के लिए उसकी प्रति है।\n\nसंदर्भ संख्या: ${referenceNumber}\nप्राप्त हुई: ${receivedText}\nविषय: ${title}\nश्रेणी: ${category}\n\nआपने जो लिखा:\n${description}\n\nहम ${resolveByText} तक आपको अपना निर्णय देने का प्रयास करेंगे। आप ऐप में सहायता (Support) के अंतर्गत इसकी स्थिति देख सकते हैं।\n\n${BRAND}`,
    },
  },
  account_approved: {
    en: {
      subject: `${BRAND}: your account is approved`,
      body: () =>
        `Hello,\n\nYour ${BRAND} account has been approved. Open the app and sign in to see what is available to you.\n\nIf you did not register with us, please ignore this email.\n\n${BRAND}`,
    },
    hi: {
      subject: `${BRAND}: आपका खाता स्वीकृत हो गया है`,
      body: () =>
        `नमस्कार,\n\nआपका ${BRAND} खाता स्वीकृत हो गया है। ऐप खोलें और लॉग इन करके देखें कि आपके लिए क्या उपलब्ध है।\n\nयदि आपने हमारे साथ पंजीकरण नहीं किया था, तो कृपया इस ईमेल को अनदेखा करें।\n\n${BRAND}`,
    },
  },
  account_rejected: {
    en: {
      subject: `${BRAND}: your registration was not approved`,
      body: () =>
        `Hello,\n\nYour ${BRAND} registration was not approved. Open the app and sign in to read the reason. The reason is not written in this email.\n\nIf you did not register with us, please ignore this email.\n\n${BRAND}`,
    },
    hi: {
      subject: `${BRAND}: आपका पंजीकरण स्वीकृत नहीं हुआ`,
      body: () =>
        `नमस्कार,\n\nआपका ${BRAND} पंजीकरण स्वीकृत नहीं हुआ। कारण जानने के लिए ऐप खोलकर लॉग इन करें। कारण इस ईमेल में नहीं लिखा है।\n\nयदि आपने हमारे साथ पंजीकरण नहीं किया था, तो कृपया इस ईमेल को अनदेखा करें।\n\n${BRAND}`,
    },
  },
  mfa_reset_notice: {
    en: {
      subject: `${BRAND}: your two-step verification was reset`,
      body: () =>
        `Hello,\n\nThe Super Admin reset the two-step verification (authenticator app) on your ${BRAND} management account, and you were signed out everywhere.\n\nWhen you next sign in, use your password as usual; you will then be asked to set up two-step verification again.\n\nIf you were not expecting this, tell the Super Admin straight away.\n`,
    },
    hi: {
      subject: `${BRAND}: आपका टू-स्टेप वेरिफिकेशन रीसेट किया गया है`,
      body: () =>
        `नमस्कार,\n\nसुपर एडमिन ने आपके ${BRAND} मैनेजमेंट खाते का टू-स्टेप वेरिफिकेशन (ऑथेंटिकेटर ऐप) रीसेट कर दिया है, और आप सभी डिवाइस से लॉग आउट हो गए हैं।\n\nअगली बार लॉग इन करते समय अपने पासवर्ड का उपयोग सामान्य रूप से करें; इसके बाद आपसे टू-स्टेप वेरिफिकेशन दोबारा सेट करने को कहा जाएगा।\n\nयदि आपको इसकी अपेक्षा नहीं थी, तो तुरंत सुपर एडमिन को बताएँ।\n`,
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
