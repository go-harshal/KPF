// The brand colours the Super Admin chose (PRD 17.2; D-0319) as style rules over the built-in ones (app/tokens.css). Only known names
// and six digit colours are ever written, whatever the service answers.
const NAMES = Object.freeze({
  primary: '--kpf-primary',
  primary2: '--kpf-primary-2',
  onPrimary: '--kpf-on-primary',
  focus: '--kpf-focus',
  accent: '--kpf-accent',
  accent2: '--kpf-accent-2',
  accentStrong: '--kpf-accent-strong',
  onAccent: '--kpf-on-accent',
});

const declarations = (set) =>
  Object.entries(NAMES)
    .filter(([key]) => /^#[0-9A-F]{6}$/.test(set?.[key] ?? ''))
    .map(([key, name]) => `${name}:${set[key]}`)
    .join(';');

/** '' when nothing was chosen. `html` in the selectors puts these above the built-in rules of the same kind. */
export function themeCss(theme) {
  const day = declarations(theme?.light);
  const night = declarations(theme?.dark);
  if (!day || !night) return '';
  return (
    `html:root{${day}}` +
    `@media (prefers-color-scheme: dark){html:root:not([data-theme='light']){${night}}}` +
    `html:root[data-theme='dark']{${night}}`
  );
}
