// The two brand colours the Super Admin may change (PRD 17.2; D-0319). Everything that depends on them is worked out here, for the
// light and the dark look, and held to the same contrast pairs as the built-in palette, so a chosen colour cannot make text unreadable.
import { contrast, dark, light, REQUIRED_PAIRS } from './tokens.js';

const HEX = /^#[0-9A-F]{6}$/;
const channels = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** `share` of `other` mixed into `colour`. */
const mix = (colour, other, share) => {
  const [a, b] = [channels(colour), channels(other)];
  return `#${a
    .map((v, i) =>
      Math.round(v + (b[i] - v) * share)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;
};
const passes = (palette, keys) =>
  REQUIRED_PAIRS.filter(([fg, bg]) => keys.includes(fg) || keys.includes(bg)).every(
    ([fg, bg, min]) => contrast(palette[fg], palette[bg]) >= min,
  );

// The nearest step from `colour` towards `end` for which `build(step)` passes every pair that uses `keys`. null when none does.
function nudge(colour, end, base, keys, build) {
  for (let i = 0; i <= 20; i += 1) {
    const set = build(mix(colour, end, i / 20));
    if (passes({ ...base, ...set }, keys)) return set;
  }
  return null;
}

const PRIMARY_KEYS = ['primary', 'primary2', 'onPrimary', 'focus'];
const ACCENT_KEYS = ['accentStrong', 'accent2', 'onAccent'];

/** '#1f4d40' -> '#1F4D40', or null when it is not a six digit colour. */
export function colourOf(value) {
  const v = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return HEX.test(v) ? v : null;
}

/**
 * { ok:true, value:{ light:{…}, dark:{…} } } — only the colours that change — or { ok:false, field, code }.
 * The main colour is used as chosen in the light look, so one too pale to read is refused. The second colour is darkened for
 * text and buttons where it needs to be; the dark look lightens both.
 */
export function brandPalette({ primary, accent }) {
  const main = colourOf(primary);
  if (!main) return { ok: false, field: 'primary', code: 'NOT_A_COLOUR' };
  const second = colourOf(accent);
  if (!second) return { ok: false, field: 'accent', code: 'NOT_A_COLOUR' };

  // the tint behind selected things is made paler until the small print on it stays readable
  const lightMain = [0.88, 0.9, 0.92, 0.94]
    .map((share) => ({ primary: main, primary2: mix(main, '#FFFFFF', share), onPrimary: '#FFFFFF', focus: main }))
    .find((set) => passes({ ...light, ...set }, PRIMARY_KEYS));
  if (!lightMain) return { ok: false, field: 'primary', code: 'COLOUR_TOO_LIGHT' };
  const lightSecond = nudge(second, '#000000', light, ACCENT_KEYS, (text) => ({
    accent: second,
    accent2: mix(second, '#FFFFFF', 0.86),
    accentStrong: text,
    onAccent: '#FFFFFF',
  }));
  const darkMain = nudge(main, '#FFFFFF', dark, PRIMARY_KEYS, (v) => ({
    primary: v,
    primary2: mix(v, dark.surface, 0.8),
    onPrimary: dark.onPrimary,
    focus: v,
  }));
  const darkSecond = nudge(second, '#FFFFFF', dark, ACCENT_KEYS, (v) => ({
    accent: v,
    accent2: mix(v, dark.surface, 0.82),
    accentStrong: v,
    onAccent: dark.onAccent,
  }));
  if (!lightSecond || !darkSecond) return { ok: false, field: 'accent', code: 'COLOUR_NOT_USABLE' };
  if (!darkMain) return { ok: false, field: 'primary', code: 'COLOUR_NOT_USABLE' };
  return { ok: true, value: { light: { ...lightMain, ...lightSecond }, dark: { ...darkMain, ...darkSecond } } };
}
