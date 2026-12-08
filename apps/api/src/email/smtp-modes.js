// Kept apart from smtp-transport.js so reading the settings does not load the mail library.
export const SMTP_TLS_MODES = Object.freeze(['implicit', 'starttls', 'none']);
