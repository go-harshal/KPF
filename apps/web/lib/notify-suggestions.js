// Suggested first wording for each event, in both languages. It is only a starting point the Super Admin may use, edit and publish;
// nothing is sent from here. The owner approved the Hindi on 2026-12-23 (D-0333). No phone number, address or other
// business detail is written into any suggestion.
const S = (enSub, enBody, hiSub, hiBody) => ({ en: { subject: enSub, body: enBody }, hi: { subject: hiSub, body: hiBody } });

export const SUGGESTIONS = {
  ACCOUNT_REGISTERED: S(
    'We have received your registration',
    'Hello {{customerName}}, thank you for registering with Kunal Poultry Farms. We will review your details and tell you the result.',
    'हमें आपका पंजीकरण मिल गया है',
    'नमस्ते {{customerName}}, कुनाल पोल्ट्री फ़ार्म्स में पंजीकरण के लिए धन्यवाद। हम आपके विवरण जाँचकर परिणाम बताएँगे।',
  ),
  ACCOUNT_APPROVED: S(
    'Your account is approved',
    'Hello {{customerName}}, your account is approved. You can now see products and prices in the app.',
    'आपका खाता स्वीकृत हो गया है',
    'नमस्ते {{customerName}}, आपका खाता स्वीकृत हो गया है। अब आप ऐप में उत्पाद और कीमतें देख सकते हैं।',
  ),
  ACCOUNT_REJECTED: S(
    'About your registration',
    'Hello {{customerName}}, we could not approve your registration. Please contact the farm for more information.',
    'आपके पंजीकरण के बारे में',
    'नमस्ते {{customerName}}, हम आपका पंजीकरण स्वीकृत नहीं कर सके। अधिक जानकारी के लिए कृपया फ़ार्म से संपर्क करें।',
  ),
  ACCOUNT_DEACTIVATED: S(
    'Your account is deactivated',
    'Hello {{customerName}}, your account has been deactivated. Please contact the farm if you think this is a mistake.',
    'आपका खाता निष्क्रिय कर दिया गया है',
    'नमस्ते {{customerName}}, आपका खाता निष्क्रिय कर दिया गया है। यदि आपको लगता है कि यह गलती है तो कृपया फ़ार्म से संपर्क करें।',
  ),
  ORDER_PLACED: S(
    'We have received your order',
    'Hello {{customerName}}, we have received order {{orderNumber}}. It will be reviewed and you will be told the result.',
    'हमें आपका ऑर्डर मिल गया है',
    'नमस्ते {{customerName}}, हमें ऑर्डर {{orderNumber}} मिल गया है। इसकी जाँच होगी और परिणाम बताया जाएगा।',
  ),
  ORDER_APPROVED: S(
    'Your order is approved',
    'Hello {{customerName}}, order {{orderNumber}} is approved. The amount to pay is {{amount}}. Please complete the payment in the app.',
    'आपका ऑर्डर स्वीकृत हो गया है',
    'नमस्ते {{customerName}}, ऑर्डर {{orderNumber}} स्वीकृत हो गया है। भुगतान की राशि {{amount}} है। कृपया ऐप में भुगतान पूरा करें।',
  ),
  ORDER_REJECTED: S(
    'About your order',
    'Hello {{customerName}}, we could not accept order {{orderNumber}}. Please open the app for details.',
    'आपके ऑर्डर के बारे में',
    'नमस्ते {{customerName}}, हम ऑर्डर {{orderNumber}} स्वीकार नहीं कर सके। विवरण के लिए कृपया ऐप खोलें।',
  ),
  ORDER_CANCELLED: S(
    'Your order is cancelled',
    'Hello {{customerName}}, order {{orderNumber}} has been cancelled. Please open the app for details.',
    'आपका ऑर्डर रद्द कर दिया गया है',
    'नमस्ते {{customerName}}, ऑर्डर {{orderNumber}} रद्द कर दिया गया है। विवरण के लिए कृपया ऐप खोलें।',
  ),
  ORDER_STATUS_CHANGED: S(
    'Update on your order',
    'Hello {{customerName}}, order {{orderNumber}} is now: {{status}}.',
    'आपके ऑर्डर की जानकारी',
    'नमस्ते {{customerName}}, ऑर्डर {{orderNumber}} की स्थिति अब: {{status}}।',
  ),
  PAYMENT_CONFIRMED: S(
    'Payment received',
    'Hello {{customerName}}, we have received your payment of {{amount}} for order {{orderNumber}}.',
    'भुगतान मिल गया है',
    'नमस्ते {{customerName}}, ऑर्डर {{orderNumber}} के लिए आपका {{amount}} का भुगतान हमें मिल गया है।',
  ),
  PAYMENT_REFUNDED: S(
    'Refund made',
    'Hello {{customerName}}, we have refunded {{amount}} for order {{orderNumber}}.',
    'पैसा वापस किया गया',
    'नमस्ते {{customerName}}, ऑर्डर {{orderNumber}} के लिए {{amount}} वापस कर दिए गए हैं।',
  ),
  CASH_REQUEST_DECIDED: S(
    'Update on your cash payment',
    'Hello {{customerName}}, your cash payment request for order {{orderNumber}} is now: {{status}}.',
    'आपके नकद भुगतान की जानकारी',
    'नमस्ते {{customerName}}, ऑर्डर {{orderNumber}} के लिए आपके नकद भुगतान अनुरोध की स्थिति अब: {{status}}।',
  ),
  COUPON_ASSIGNED: S(
    'A coupon for you',
    'Hello {{customerName}}, you have a new coupon: {{couponCode}}. It is valid until {{expiryDate}}.',
    'आपके लिए एक कूपन',
    'नमस्ते {{customerName}}, आपके लिए नया कूपन है: {{couponCode}}। यह {{expiryDate}} तक मान्य है।',
  ),
  COUPON_EXPIRING: S(
    'Your coupon is about to expire',
    'Hello {{customerName}}, your coupon {{couponCode}} expires on {{expiryDate}}.',
    'आपका कूपन जल्द समाप्त होने वाला है',
    'नमस्ते {{customerName}}, आपका कूपन {{couponCode}} {{expiryDate}} को समाप्त हो रहा है।',
  ),
  COUPON_REVOKED: S(
    'A coupon was taken back',
    'Hello {{customerName}}, your coupon {{couponCode}} can no longer be used.',
    'एक कूपन वापस ले लिया गया',
    'नमस्ते {{customerName}}, आपका कूपन {{couponCode}} अब उपयोग नहीं किया जा सकता।',
  ),
  TICKET_UPDATED: S(
    'Update on your ticket',
    'Hello {{customerName}}, ticket {{ticketNumber}} is now: {{status}}. Please open the app to read the reply.',
    'आपके टिकट की जानकारी',
    'नमस्ते {{customerName}}, टिकट {{ticketNumber}} की स्थिति अब: {{status}}। उत्तर पढ़ने के लिए कृपया ऐप खोलें।',
  ),
  GRIEVANCE_UPDATED: S(
    'Update on your complaint',
    'Hello {{customerName}}, complaint {{referenceNumber}} is now: {{status}}. Please open the app for details.',
    'आपकी शिकायत की जानकारी',
    'नमस्ते {{customerName}}, शिकायत {{referenceNumber}} की स्थिति अब: {{status}}। विवरण के लिए कृपया ऐप खोलें।',
  ),
  ORDER_AWAITING_REVIEW: S(
    'An order is waiting for review',
    'Order {{orderNumber}} from {{customerName}} is waiting for your review.',
    'एक ऑर्डर जाँच की प्रतीक्षा में है',
    '{{customerName}} का ऑर्डर {{orderNumber}} आपकी जाँच की प्रतीक्षा में है।',
  ),
  CASH_REQUEST_PENDING: S(
    'A cash payment needs your decision',
    'Cash of {{amount}} recorded for order {{orderNumber}} ({{customerName}}) is waiting for you to check and decide.',
    'एक नकद भुगतान पर आपका निर्णय चाहिए',
    'ऑर्डर {{orderNumber}} ({{customerName}}) के लिए दर्ज {{amount}} नकद आपकी जाँच और निर्णय की प्रतीक्षा में है।',
  ),
  TICKET_ESCALATED: S(
    'A ticket has been escalated',
    'Ticket {{ticketNumber}} has been escalated and needs your attention.',
    'एक टिकट आगे बढ़ाया गया है',
    'टिकट {{ticketNumber}} को आगे बढ़ाया गया है और उसे आपके ध्यान की ज़रूरत है।',
  ),
  GRIEVANCE_ESCALATED: S(
    'A complaint has been escalated',
    'Complaint {{referenceNumber}} has been escalated and needs your attention.',
    'एक शिकायत आगे बढ़ाई गई है',
    'शिकायत {{referenceNumber}} को आगे बढ़ाया गया है और उसे आपके ध्यान की ज़रूरत है।',
  ),
  STAFF_EMAIL_CORRECTED: S(
    'An invitation address was corrected',
    'The e-mail address of {{staffName}}, whom you invited, was corrected and a new link was sent to it.',
    'आमंत्रण का ईमेल पता सुधारा गया',
    'जिन {{staffName}} को आपने आमंत्रित किया था, उनका ईमेल पता सुधारा गया और नए पते पर नया लिंक भेजा गया।',
  ),
  LOW_STOCK_ALERT: S(
    'Low stock',
    '{{productName}} is low: {{quantity}} left.',
    'स्टॉक कम है',
    '{{productName}} का स्टॉक कम है: {{quantity}} बचा है।',
  ),
};
