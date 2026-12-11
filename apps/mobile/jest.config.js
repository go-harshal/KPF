module.exports = {
  preset: '@react-native/jest-preset',
  // The navigation packages ship modern JavaScript that Jest must convert, like the React Native ones.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation|react-native-screens|react-native-safe-area-context)/)',
  ],
  // The two native-storage packages are replaced by in-memory versions: Jest has no phone to store on.
  moduleNameMapper: {
    '^@react-native-async-storage/async-storage$': '<rootDir>/jest/async-storage.js',
    '^react-native-keychain$': '<rootDir>/jest/keychain.js',
  },
};
