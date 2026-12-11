import {
  checkAddress,
  checkLogin,
  checkNewPassword,
  formatMobileInput,
  normalizeIdentifier,
  checkProfile,
  maskEmail,
  registrationBody,
  tokenFromPaste,
} from '../src/auth/rules.js';

const goodProfile = {
  fullName: 'Ramesh Patel',
  businessName: 'Patel Poultry Mart',
  email: 'ramesh@example.test',
  mobile: '98765 43210',
  customerType: 'TRADER',
  alternateMobile: '',
  gstin: '',
  password: 'a-long-enough-password',
  passwordAgain: 'a-long-enough-password',
};
const goodAddress = {
  stateId: 's',
  districtId: 'd',
  talukaId: 't',
  villageCityId: 'v',
  pinCodeId: 'p',
  addressLine1: 'Shop 4, Main Market',
};

test('a complete profile has no problems; each mistake gets its own code', () => {
  expect(checkProfile(goodProfile)).toEqual({});
  expect(
    checkProfile({
      ...goodProfile,
      fullName: 'R',
      businessName: '',
      email: 'nope',
      mobile: '12345',
      customerType: '',
      password: 'short',
      passwordAgain: 'short',
    }),
  ).toEqual({
    fullName: 'NAME_LENGTH',
    businessName: 'BUSINESS_LENGTH',
    email: 'EMAIL_NOT_VALID',
    mobile: 'MOBILE_NOT_VALID',
    customerType: 'TYPE_REQUIRED',
    password: 'PASSWORD_LENGTH',
  });
  expect(
    checkProfile({ ...goodProfile, passwordAgain: 'different-password-1' }),
  ).toEqual({ passwordAgain: 'PASSWORD_MISMATCH' });
  expect(
    checkProfile({ ...goodProfile, alternateMobile: '123', gstin: 'abc' }),
  ).toEqual({ alternateMobile: 'MOBILE_NOT_VALID', gstin: 'GSTIN_NOT_VALID' });
  expect(
    checkProfile({
      ...goodProfile,
      mobile: '+919876543210',
      alternateMobile: '98765-43211',
      gstin: '23abcde1234f1z5',
    }),
  ).toEqual({});
});

test('the address needs all five places and a first line of 3 to 200 characters', () => {
  expect(checkAddress(goodAddress)).toEqual({});
  expect(checkAddress({ addressLine1: 'ab' })).toEqual({
    stateId: 'PLACE_REQUIRED',
    districtId: 'PLACE_REQUIRED',
    talukaId: 'PLACE_REQUIRED',
    villageCityId: 'PLACE_REQUIRED',
    pinCodeId: 'PLACE_REQUIRED',
    addressLine1: 'LINE1_LENGTH',
  });
  expect(
    checkAddress({
      ...goodAddress,
      addressLine2: 'x'.repeat(201),
      landmark: 'y'.repeat(151),
    }),
  ).toEqual({
    addressLine2: 'LINE_TOO_LONG',
    landmark: 'LANDMARK_TOO_LONG',
  });
});

test('the registration body matches the contract: one requested type, cleaned numbers, optional fields only when typed, consent versions', () => {
  const body = registrationBody({
    profile: {
      ...goodProfile,
      alternateMobile: '98765 43211',
      gstin: ' 23abcde1234f1z5 ',
    },
    address: { ...goodAddress, addressLine2: ' ', landmark: ' Near the tank ' },
    consent: {
      termsVersion: '3',
      privacyNoticeVersion: '2',
      language: 'hi',
      marketingConsent: false,
    },
  });
  expect(body).toEqual({
    fullName: 'Ramesh Patel',
    businessName: 'Patel Poultry Mart',
    email: 'ramesh@example.test',
    mobile: '9876543210',
    password: 'a-long-enough-password',
    customerTypesRequested: ['TRADER'],
    address: {
      stateId: 's',
      districtId: 'd',
      talukaId: 't',
      villageCityId: 'v',
      pinCodeId: 'p',
      addressLine1: 'Shop 4, Main Market',
      landmark: 'Near the tank',
    },
    consent: {
      accepted: true,
      termsVersion: '3',
      privacyNoticeVersion: '2',
      language: 'hi',
      marketingConsent: false,
    },
    alternateMobile: '9876543211',
    gstin: '23ABCDE1234F1Z5',
  });
  expect(JSON.stringify(body)).not.toContain('passwordAgain');
  const plain = registrationBody({
    profile: goodProfile,
    address: goodAddress,
    consent: { termsVersion: '1', privacyNoticeVersion: '1', language: 'en' },
  });
  expect(plain.alternateMobile).toBeUndefined();
  expect(plain.gstin).toBeUndefined();
  expect(plain.consent.marketingConsent).toBe(false);
});

test('the sign-in form needs an identifier of 6 or more characters and a password', () => {
  expect(checkLogin({ identifier: 'a@x.co', password: 'x' })).toEqual({});
  expect(checkLogin({ identifier: ' abc ', password: '' })).toEqual({
    identifier: 'IDENTIFIER_REQUIRED',
    password: 'PASSWORD_REQUIRED',
  });
});

test('a pasted link or bare token gives the token; anything else gives nothing', () => {
  const token = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
  expect(
    tokenFromPaste(`https://example.test/verify-email?token=${token}`),
  ).toBe(token);
  expect(
    tokenFromPaste(`  https://example.test/x?a=1&token=${token}&b=2 `),
  ).toBe(token);
  expect(tokenFromPaste(token)).toBe(token);
  expect(
    tokenFromPaste('https://example.test/verify-email?token=short'),
  ).toBeNull();
  expect(
    tokenFromPaste('hello world, this is not a token at all, sorry'),
  ).toBeNull();
  expect(tokenFromPaste('')).toBeNull();
  expect(tokenFromPaste(undefined)).toBeNull();
  expect(tokenFromPaste('https://x.test/?token=%E0%A4%A')).toBeNull();
});

test('an email is masked to its first letter and its domain', () => {
  expect(maskEmail('ramesh@example.in')).toBe('r***@example.in');
  expect(maskEmail('@example.in')).toBe('');
  expect(maskEmail(undefined)).toBe('');
});


test('the mobile box keeps ten digits, drops a pasted +91, and groups them for reading', () => {
  expect(formatMobileInput('98765')).toBe('98765');
  expect(formatMobileInput('9876543')).toBe('98765 43');
  expect(formatMobileInput('98765 43210')).toBe('98765 43210');
  expect(formatMobileInput('+91 98765-43210')).toBe('98765 43210');
  expect(formatMobileInput('919876543210')).toBe('98765 43210');
  expect(formatMobileInput('9123456789')).toBe('91234 56789'); // a real number that starts with 91 is kept whole
  expect(formatMobileInput('987654321099')).toBe('98765 43210');
  expect(formatMobileInput('abc')).toBe('');
  expect(formatMobileInput(undefined)).toBe('');
});

test('the sign-in identifier: numbers become 10 digits, emails are only trimmed', () => {
  expect(normalizeIdentifier(' 98765 43210 ')).toBe('9876543210');
  expect(normalizeIdentifier('+91-9876543210')).toBe('9876543210');
  expect(normalizeIdentifier('  Ramesh@Example.in ')).toBe('Ramesh@Example.in');
  expect(normalizeIdentifier(undefined)).toBe('');
});

test('a new password must be 12 to 256 characters', () => {
  expect(checkNewPassword('a'.repeat(11))).toBe('PASSWORD_LENGTH');
  expect(checkNewPassword('a'.repeat(12))).toBeNull();
  expect(checkNewPassword('a'.repeat(257))).toBe('PASSWORD_LENGTH');
  expect(checkNewPassword(undefined)).toBe('PASSWORD_LENGTH');
});
