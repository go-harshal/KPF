// Push messages are Android only for now: the iOS build leaves these two packages out (they would need an Apple push key).
module.exports = {
  dependencies: {
    '@react-native-firebase/app': { platforms: { ios: null } },
    '@react-native-firebase/messaging': { platforms: { ios: null } },
  },
};
