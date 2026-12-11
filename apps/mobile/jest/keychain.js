/* eslint-env jest */
// In-memory stand-in for react-native-keychain, used only by Jest (see jest.config.js).
const items = new Map();
module.exports = {
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly' },
  setGenericPassword: jest.fn(async (username, password, options = {}) => {
    items.set(options.service ?? 'default', { username, password });
    return { service: options.service ?? 'default' };
  }),
  getGenericPassword: jest.fn(async (options = {}) => items.get(options.service ?? 'default') ?? false),
  resetGenericPassword: jest.fn(async (options = {}) => items.delete(options.service ?? 'default')),
};
