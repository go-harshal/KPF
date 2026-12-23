/* eslint-env jest */
// Stand-in for @react-native-firebase/app, used only by Jest. No Firebase project unless a test adds one.
module.exports = { __esModule: true, getApps: jest.fn(() => []) };
