/* eslint-env jest */
// Stand-in for react-native-blob-util, used only by Jest (see jest.config.js). A test says what the download and the viewer do.
const fetch = jest.fn(async () => ({ info: () => ({ status: 200 }) }));
const config = jest.fn(() => ({ fetch }));
const RNBlobUtil = { config, fetch, fs: { dirs: { CacheDir: '/cache' }, unlink: jest.fn(async () => {}) }, open: { file: jest.fn(async () => {}) } };
module.exports = { __esModule: true, default: RNBlobUtil };
