// The brand colours chosen in the portal (PRD 17.2; D-0319), laid over the built-in palette. Kept in memory: the built-in colours
// show until the business facts have been read.
import { useSyncExternalStore } from 'react';
import { darkColors, lightColors } from './tokens.js';

const NAMES = ['primary', 'primary2', 'onPrimary', 'focus', 'accent', 'accent2', 'accentStrong', 'onAccent'];
const listeners = new Set();
let palettes = null; // { light, dark } when colours were chosen
let asRead = '';

const only = set => Object.fromEntries(NAMES.filter(k => /^#[0-9A-F]{6}$/.test(set?.[k] ?? '')).map(k => [k, set[k]]));

/** `theme` is what the server answered ({ light, dark }) or nothing for the built-in colours. */
export function setBrandTheme(theme) {
  const next = theme ? JSON.stringify(theme) : '';
  if (next === asRead) return;
  asRead = next;
  palettes = theme
    ? { light: { ...lightColors, ...only(theme.light) }, dark: { ...darkColors, ...only(theme.dark) } }
    : null;
  listeners.forEach(tell => tell());
}

const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useBrandPalettes() {
  return useSyncExternalStore(subscribe, () => palettes);
}
