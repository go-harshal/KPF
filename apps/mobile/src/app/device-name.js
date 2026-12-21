// A readable name for this phone, shown to the customer in "Signed-in devices" (for example "Samsung SM-A515F (Android 13)").
// Uses only what React Native already exposes; nothing is read from the phone beyond the brand, model and system version.
const clean = v => String(v ?? '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim();

export function deviceName(platform) {
  const os = platform?.OS;
  const c = platform?.constants ?? {};
  if (os === 'android') {
    const brand = clean(c.Brand);
    const model = clean(c.Model);
    const maker = brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : '';
    const who = model && maker && !model.toLowerCase().startsWith(maker.toLowerCase()) ? `${maker} ${model}` : model || maker || 'Android phone';
    const release = clean(c.Release);
    return (release ? `${who} (Android ${release})` : who).slice(0, 80);
  }
  if (os === 'ios') {
    const idiom = c.interfaceIdiom === 'pad' ? 'iPad' : 'iPhone';
    const version = clean(c.osVersion ?? platform?.Version);
    return (version ? `${idiom} (iOS ${version})` : idiom).slice(0, 80);
  }
  return `${clean(os)} ${clean(platform?.Version)}`.trim().slice(0, 80);
}
