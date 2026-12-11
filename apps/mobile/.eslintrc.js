module.exports = {
  root: true,
  extends: '@react-native',
  rules: {
    // Colours come from the theme at run time (light, dark), so many styles are built next to the component that uses them.
    'react-native/no-inline-styles': 'off',
  },
};
