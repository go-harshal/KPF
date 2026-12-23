module.exports = {
  preset: '@react-native/jest-preset',
  // The navigation packages ship modern JavaScript that Jest must convert, like the React Native ones.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation|react-native-screens|react-native-safe-area-context)/)',
  ],
  // The native packages are replaced by stand-ins: Jest has no phone to store on or take photos from.
  moduleNameMapper: {
    '^@react-native-async-storage/async-storage$': '<rootDir>/jest/async-storage.js',
    '^react-native-keychain$': '<rootDir>/jest/keychain.js',
    '^react-native-image-picker$': '<rootDir>/jest/image-picker.js',
    '^react-native-razorpay$': '<rootDir>/jest/razorpay.js',
    '^react-native-blob-util$': '<rootDir>/jest/blob-util.js',
    '^@react-native-firebase/app$': '<rootDir>/jest/firebase-app.js',
    '^@react-native-firebase/messaging$': '<rootDir>/jest/firebase-messaging.js',
  },
};
