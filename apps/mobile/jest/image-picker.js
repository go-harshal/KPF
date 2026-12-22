/* eslint-env jest */
// Stand-in for react-native-image-picker, used only by Jest (see jest.config.js): there is no phone and no photo library.
module.exports = { launchImageLibrary: jest.fn(async () => ({ didCancel: true })) };
