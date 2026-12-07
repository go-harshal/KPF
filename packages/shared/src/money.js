// Money is integer paise. Never floating point. Decimal rupees are only a display format.
export function toPaise(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('paise must be a non-negative safe integer');
  return value;
}
export function formatPaise(paise) {
  toPaise(paise);
  const rupees = Math.floor(paise / 100);
  const rest = String(paise % 100).padStart(2, '0');
  return `${rupees}.${rest}`;
}
