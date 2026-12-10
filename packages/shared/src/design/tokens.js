// Design tokens for web and mobile (D-0142).
// `source` is the owner-supplied provisional palette (04_design_reference/figma_kit_docs/design-tokens.json), copied unchanged.
// The brand colour and logo are NOT approved yet; every value here can change when the owner approves a final palette.
// `derived` holds values this project added because a source pair misses WCAG 2.2 AA (see design-tokens.test.js):
//   accentStrong  - the amber for text and for buttons that carry white text (the source accent is 3.43:1)
//   controlBorder - form-field and control outlines, which need 3:1 (the source line colour is 1.35:1)
//   mutedOnTint   - secondary text on the tinted surface (the source muted is 4.35:1 there)
// `dark` is a proposed dark palette; the source has none. All three are proposals until the owner signs off.
export const source = Object.freeze({
  canvas: '#F5F5F1',
  surface: '#FFFFFF',
  surface2: '#EEF1EC',
  ink: '#202B27',
  muted: '#66736D',
  line: '#D9DFD9',
  primary: '#1F4D40',
  primary2: '#E4EEE8',
  accent: '#C27A35',
  accent2: '#F7EBDD',
  success: '#24724A',
  successBg: '#E5F2E9',
  warning: '#8A5B10',
  warningBg: '#F7F0DB',
  danger: '#A63832',
  dangerBg: '#F8E9E7',
  info: '#285E82',
  infoBg: '#E7F0F6',
  nav: '#F8F9F6',
  white: '#FFFFFF',
  black: '#111816',
});

export const derived = Object.freeze({
  accentStrong: '#955E29',
  controlBorder: '#8B8F8B',
  mutedOnTint: '#606C67',
});

// Text colour that goes on a filled primary or accent button.
export const light = Object.freeze({ ...source, ...derived, onPrimary: '#FFFFFF', onAccent: '#FFFFFF', focus: '#1F4D40' });

export const dark = Object.freeze({
  canvas: '#111816',
  surface: '#19231F',
  surface2: '#21302A',
  ink: '#E8EEEA',
  muted: '#A5B2AB',
  mutedOnTint: '#A5B2AB',
  line: '#34443D',
  controlBorder: '#7F8E86',
  primary: '#8FCDB5',
  primary2: '#1F3A31',
  onPrimary: '#0F1A16',
  accent: '#E3A869',
  accentStrong: '#E3A869',
  onAccent: '#1E1408',
  accent2: '#3A2C1B',
  success: '#7FD1A0',
  successBg: '#1B3326',
  warning: '#E5C277',
  warningBg: '#3A2F14',
  danger: '#F0A39C',
  dangerBg: '#40201D',
  info: '#8CC3E6',
  infoBg: '#1B3040',
  nav: '#141D1A',
  white: '#FFFFFF',
  black: '#000000',
  focus: '#8FCDB5',
});

export const layout = Object.freeze({
  spacingBase: 8,
  mobileMargin: 20,
  adminSidebar: 240,
  webContentMaxWidth: 1440,
  controlHeight: 48,
  radius: 8,
  minTouchTarget: 44,
  focusRingWidth: 2,
});

export const fonts = Object.freeze({ english: 'Noto Sans', hindi: 'Noto Sans Devanagari' });

/** WCAG 2.x contrast ratio of two #RRGGBB colours. */
export function contrast(a, b) {
  const lum = (h) => {
    const c = [1, 3, 5]
      .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Every foreground/background pair the UI is allowed to use, and the ratio each must reach. 4.5 = normal text, 3 = large text, icons and control outlines. */
export const REQUIRED_PAIRS = Object.freeze([
  ['ink', 'canvas', 4.5],
  ['ink', 'surface', 4.5],
  ['ink', 'surface2', 4.5],
  ['muted', 'surface', 4.5],
  ['muted', 'canvas', 4.5],
  ['ink', 'nav', 4.5],
  ['muted', 'nav', 4.5],
  ['primary', 'nav', 4.5],
  ['mutedOnTint', 'surface2', 4.5],
  ['mutedOnTint', 'primary2', 4.5],
  ['onPrimary', 'primary', 4.5],
  ['primary', 'surface', 4.5],
  ['primary', 'canvas', 4.5],
  ['primary', 'primary2', 4.5],
  ['onAccent', 'accentStrong', 4.5],
  ['accentStrong', 'surface', 4.5],
  ['accentStrong', 'canvas', 4.5],
  ['ink', 'accent2', 4.5],
  ['accentStrong', 'accent2', 4.5],
  ['success', 'successBg', 4.5],
  ['warning', 'warningBg', 4.5],
  ['danger', 'dangerBg', 4.5],
  ['info', 'infoBg', 4.5],
  ['controlBorder', 'surface', 3],
  ['controlBorder', 'canvas', 3],
  ['focus', 'surface', 3],
  ['focus', 'canvas', 3],
]);
