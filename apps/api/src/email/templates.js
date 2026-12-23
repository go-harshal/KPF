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
  // Sent when Super Admin or a General Manager creates a staff account, and again when they send a new link (D-0188). The person has no
  // language setting yet, so ONE bilingual text is used for both locales. The token sits after the "#" in the link, which a browser never
  // sends to a server. The text never holds a password; the person chooses it on the page.
  staff_invite: (() => {
    const both = {
      subject: `${BRAND}: set up your management account / अपना मैनेजमेंट खाता सेट करें`,
      body: ({ link, expiresText = '', expiresMinutes, fullName = '' }) => {
        const en = expiresMinutes ? humanDuration(expiresMinutes, 'en') : expiresText;
        const hi = expiresMinutes ? humanDuration(expiresMinutes, 'hi') : expiresText;
        const name = String(fullName).trim();
        return (
          `Hello${name ? ` ${name}` : ''},\n\nYou have been invited to the ${BRAND} management portal. Open this link to choose your password and finish setting up your account:\n\n${link}\n\nThe link works once and expires in ${en}. The page asks for this email address and a new password of at least 14 characters. Super Admin and General Manager accounts also set up an authenticator app right after the first sign-in.\n\nIf you were not expecting this, ignore this email: nothing happens unless the link is used.\n\n` +
          `----------\n\nनमस्कार${name ? ` ${name}` : ''},\n\nआपको ${BRAND} मैनेजमेंट पोर्टल पर आमंत्रित किया गया है। अपना पासवर्ड चुनने और खाता तैयार करने के लिए यह लिंक खोलें:\n\n${link}\n\nयह लिंक केवल एक बार काम करता है और ${hi} में समाप्त हो जाता है। पेज इसी ईमेल पते और कम से कम 14 अक्षरों के नए पासवर्ड की माँग करेगा। सुपर एडमिन और जनरल मैनेजर के खाते में पहले साइन-इन के तुरंत बाद ऑथेंटिकेटर ऐप भी सेट करना होता है।\n\nयदि आप इसकी अपेक्षा नहीं कर रहे थे तो इस ईमेल को अनदेखा करें: लिंक इस्तेमाल किए बिना कुछ नहीं होता।\n\n${BRAND}`
        );
      },
    };
    return { en: both, hi: both };
  })(),
  // Staff password recovery (D-0189). The staff member has no language setting, so ONE bilingual text is used for both locales. The token
  // sits after the "#" in the link, which a browser never sends to a server. Neither text holds a password.
  staff_password_reset: (() => {
    const both = {
      subject: `${BRAND}: reset your management portal password / अपना मैनेजमेंट पोर्टल पासवर्ड रीसेट करें`,
      body: ({ link, expiresText = '', expiresMinutes, fullName = '' }) => {
        const en = expiresMinutes ? humanDuration(expiresMinutes, 'en') : expiresText;
        const hi = expiresMinutes ? humanDuration(expiresMinutes, 'hi') : expiresText;
        const name = String(fullName).trim();
        return (
          `Hello${name ? ` ${name}` : ''},\n\nWe received a request to reset your ${BRAND} management portal password. Open this link to choose a new one:\n\n${link}\n\nThe link works once and expires in ${en}. Resetting signs you out of every device. If your account uses an authenticator app, you will still need it to sign in.\n\nIf you did not ask for this, ignore this email: your password stays the same unless the link is used.\n\n` +
          `----------\n\nनमस्कार${name ? ` ${name}` : ''},\n\nहमें आपके ${BRAND} मैनेजमेंट पोर्टल का पासवर्ड रीसेट करने का अनुरोध मिला है। नया पासवर्ड चुनने के लिए यह लिंक खोलें:\n\n${link}\n\nयह लिंक केवल एक बार काम करता है और ${hi} में समाप्त हो जाता है। पासवर्ड रीसेट होते ही आप सभी डिवाइस से साइन-आउट हो जाएँगे। यदि आपका खाता ऑथेंटिकेटर ऐप का उपयोग करता है, तो साइन-इन के लिए वह फिर भी चाहिए होगा।\n\nयदि आपने यह अनुरोध नहीं किया है तो इस ईमेल को अनदेखा करें: लिंक इस्तेमाल किए बिना आपका पासवर्ड नहीं बदलता।\n\n${BRAND}`
        );
      },
    };
    return { en: both, hi: both };
  })(),
  // Sent after a staff password was changed with a reset link, so the real owner of the mailbox learns of it. No link, no secret.
  staff_password_changed: (() => {
    const both = {
      subject: `${BRAND}: your management portal password was changed / आपका मैनेजमेंट पोर्टल पासवर्ड बदल दिया गया`,
      body: ({ fullName = '' }) => {
        const name = String(fullName).trim();
        return (
          `Hello${name ? ` ${name}` : ''},\n\nThe password of your ${BRAND} management account was just changed with a reset link, and you were signed out of every device. If you did this, nothing more is needed.\n\nIf you did not do this, tell the Super Admin straight away.\n\n` +
          `----------\n\nनमस्कार${name ? ` ${name}` : ''},\n\nआपके ${BRAND} मैनेजमेंट खाते का पासवर्ड अभी रीसेट लिंक से बदला गया है, और आप सभी डिवाइस से साइन-आउट हो गए हैं। यदि यह आपने किया है, तो आगे कुछ करने की ज़रूरत नहीं है।\n\nयदि यह आपने नहीं किया है, तो तुरंत सुपर एडमिन को बताएँ।\n\n${BRAND}`
        );
      },
    };
    return { en: both, hi: both };
  })(),
  // Sent to an ACTIVE staff member when Super Admin switches two-step verification on or off for them (D-0190). The person has no language
  // setting, so ONE bilingual text is used for both locales. No link and no secret.
  mfa_requirement_on: (() => {
    const both = {
      subject: `${BRAND}: two-step verification is now required on your account / आपके खाते में टू-स्टेप वेरिफिकेशन अब ज़रूरी है`,
      body: ({ fullName = '' }) => {
        const name = String(fullName).trim();
        return (
          `Hello${name ? ` ${name}` : ''},\n\nThe Super Admin has switched on two-step verification for your ${BRAND} management account, and you were signed out of every device.\n\nWhen you next sign in, enter your password as usual. You will then be asked to set up an authenticator app on your phone before you can do anything else. After that, you need the app's six-digit code every time you sign in.\n\nIf you were not expecting this, tell the Super Admin.\n\n` +
          `----------\n\nनमस्कार${name ? ` ${name}` : ''},\n\nसुपर एडमिन ने आपके ${BRAND} मैनेजमेंट खाते के लिए टू-स्टेप वेरिफिकेशन चालू कर दिया है, और आप सभी डिवाइस से साइन-आउट हो गए हैं।\n\nअगली बार साइन-इन करते समय अपना पासवर्ड सामान्य रूप से डालें। इसके बाद कोई और काम करने से पहले आपसे अपने फ़ोन पर ऑथेंटिकेटर ऐप सेट करने को कहा जाएगा। उसके बाद हर साइन-इन पर ऐप का छह अंकों का कोड चाहिए होगा।\n\nयदि आपको इसकी अपेक्षा नहीं थी, तो सुपर एडमिन को बताएँ।\n\n${BRAND}`
        );
      },
    };
    return { en: both, hi: both };
  })(),
  mfa_requirement_off: (() => {
    const both = {
      subject: `${BRAND}: two-step verification is no longer required on your account / आपके खाते में टू-स्टेप वेरिफिकेशन अब ज़रूरी नहीं`,
      body: ({ fullName = '' }) => {
        const name = String(fullName).trim();
        return (
          `Hello${name ? ` ${name}` : ''},\n\nThe Super Admin has switched off the two-step verification requirement for your ${BRAND} management account, and you were signed out of every device.\n\nSign in again with your password as usual. You will not be asked to set up an authenticator app.\n\nIf you were not expecting this, tell the Super Admin.\n\n` +
          `----------\n\nनमस्कार${name ? ` ${name}` : ''},\n\nसुपर एडमिन ने आपके ${BRAND} मैनेजमेंट खाते के लिए टू-स्टेप वेरिफिकेशन की ज़रूरत बंद कर दी है, और आप सभी डिवाइस से साइन-आउट हो गए हैं।\n\nअपने पासवर्ड से सामान्य रूप से फिर साइन-इन करें। आपसे ऑथेंटिकेटर ऐप सेट करने को नहीं कहा जाएगा।\n\nयदि आपको इसकी अपेक्षा नहीं थी, तो सुपर एडमिन को बताएँ।\n\n${BRAND}`
        );
      },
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
  account_suspended: {
    en: {
      subject: `${BRAND}: your account is suspended`,
      body: () =>
        `Hello,\n\nYour ${BRAND} account has been suspended. You cannot place orders for now. You can still sign in to raise a complaint or a privacy request. The reason is not written in this email.\n\nIf you have questions, contact us through the app or the business contact.\n\n${BRAND}`,
    },
    hi: {
      subject: `${BRAND}: आपका खाता निलंबित किया गया है`,
      body: () =>
        `नमस्कार,\n\nआपका ${BRAND} खाता निलंबित कर दिया गया है। फ़िलहाल आप ऑर्डर नहीं दे सकते। आप शिकायत या गोपनीयता अनुरोध के लिए अब भी लॉग इन कर सकते हैं। कारण इस ईमेल में नहीं लिखा है।\n\nकोई प्रश्न हो तो ऐप या व्यवसाय के संपर्क माध्यम से हमसे बात करें।\n\n${BRAND}`,
    },
  },
  account_deactivated: {
    en: {
      subject: `${BRAND}: your account is deactivated`,
      body: () =>
        `Hello,\n\nYour ${BRAND} account has been deactivated and can no longer be used to sign in. The reason is not written in this email.\n\nIf you have questions, contact us through the app or the business contact.\n\n${BRAND}`,
    },
    hi: {
      subject: `${BRAND}: आपका खाता निष्क्रिय किया गया है`,
      body: () =>
        `नमस्कार,\n\nआपका ${BRAND} खाता निष्क्रिय कर दिया गया है और अब लॉग इन के लिए उपयोग नहीं किया जा सकता। कारण इस ईमेल में नहीं लिखा है।\n\nकोई प्रश्न हो तो ऐप या व्यवसाय के संपर्क माध्यम से हमसे बात करें।\n\n${BRAND}`,
    },
  },
  account_reactivated: {
    en: {
      subject: `${BRAND}: your account is active again`,
      body: () =>
        `Hello,\n\nYour ${BRAND} account is active again. Open the app and sign in to continue.\n\nIf you have questions, contact us through the app or the business contact.\n\n${BRAND}`,
    },
    hi: {
      subject: `${BRAND}: आपका खाता फिर से सक्रिय है`,
      body: () =>
        `नमस्कार,\n\nआपका ${BRAND} खाता फिर से सक्रिय हो गया है। जारी रखने के लिए ऐप खोलकर लॉग इन करें।\n\nकोई प्रश्न हो तो ऐप या व्यवसाय के संपर्क माध्यम से हमसे बात करें।\n\n${BRAND}`,
    },
  },
  password_changed: {
    en: {
      subject: `${BRAND}: your password was changed`,
      body: () =>
        `Hello,\n\nThe password of your ${BRAND} account was just changed, and your other signed-in devices were signed out.\n\nIf this was not you, use "Forgot password?" in the app to set a new one, and contact us through the business contact.\n\n${BRAND}`,
    },
    hi: {
      subject: `${BRAND}: आपका पासवर्ड बदला गया है`,
      body: () =>
        `नमस्कार,\n\nआपके ${BRAND} खाते का पासवर्ड अभी बदला गया है, और आपके अन्य लॉग इन डिवाइस लॉग आउट कर दिए गए हैं।\n\nयदि यह आपने नहीं किया, तो ऐप में "पासवर्ड भूल गए?" से नया पासवर्ड बनाएँ और व्यवसाय के संपर्क माध्यम से हमें बताएँ।\n\n${BRAND}`,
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
  // An order, ticket, complaint, coupon or stock notice (D-0337): the words are the Super Admin's published text, already filled in.
  if (template === 'event_notice')
    return {
      subject: `${BRAND}: ${String(payload.subject ?? '').replace(/[\r\n]+/g, ' ')}`,
      text: `${payload.body ?? ''}\n\n${BRAND}\n`,
    };
  const t = T[template]?.[locale === 'hi' ? 'hi' : 'en'];
  if (!t) throw new Error(`unknown email template ${template}`);
  return { subject: t.subject, text: t.body(payload) };
}
