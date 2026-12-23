/* eslint-env jest */
// Stand-in for @react-native-firebase/messaging, used only by Jest. A test says what Google and the phone do.
module.exports = {
  __esModule: true,
  getMessaging: jest.fn(() => ({})),
  getToken: jest.fn(async () => 'fcm-token-for-tests'),
  deleteToken: jest.fn(async () => {}),
  onTokenRefresh: jest.fn(() => () => {}),
  onNotificationOpenedApp: jest.fn(() => () => {}),
  getInitialNotification: jest.fn(async () => null),
  setBackgroundMessageHandler: jest.fn(),
};
