/* eslint-env jest */
// In-memory stand-in for @react-native-async-storage/async-storage, used only by Jest (see jest.config.js).
const data = new Map();
module.exports = {
  __esModule: true,
  default: {
    getItem: jest.fn(async key => (data.has(key) ? data.get(key) : null)),
    setItem: jest.fn(async (key, value) => {
      data.set(key, String(value));
    }),
    removeItem: jest.fn(async key => {
      data.delete(key);
    }),
    clear: jest.fn(async () => {
      data.clear();
    }),
  },
};
