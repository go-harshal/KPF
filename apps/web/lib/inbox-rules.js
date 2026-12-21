// The staff inbox (D-0205): pure rules, kept apart from the screen so they can be tested without a browser.

// The only pages a notice may send staff to. The server already limits the link; the portal checks again and falls back to no link.
const LINK = /^\/portal\/(?:orders|tickets|grievances)\/[A-Za-z0-9_-]{1,64}$|^\/portal\/inventory$/;
export const safeLink = (actionUrl) => (typeof actionUrl === 'string' && LINK.test(actionUrl) ? actionUrl : null);

// A notice's text in the page language, falling back to the other one when that is empty.
export const pick = (text, lang) => {
  const other = lang === 'hi' ? 'en' : 'hi';
  return (text?.[lang] || text?.[other] || '').trim();
};

// The number on the bell: nothing at zero, and "25+" when the first page of unread notices is full.
export const badgeText = (count, pageSize = 25) => (count <= 0 ? '' : count >= pageSize ? `${pageSize}+` : String(count));
