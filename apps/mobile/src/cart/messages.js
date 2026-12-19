// The words for a refused cart, quote or order call. `t` is the screen's translator; `codes` are the coupon codes that were sent, in order,
// so a refusal that names "couponCodes[1]" can be shown with the code the person typed.
import { cartFailure, couponProblems, couponReasonKey } from './rules.js';

/** { key, text } for a refused call (res = { status, code, errors }). */
export function refusal(t, res, codes = []) {
  const key = cartFailure(res.status, res.code, res.errors);
  if (key !== 'coupon') return { key, text: t(`cart_err_${key}`) };
  const first = couponProblems(res.errors)[0];
  const bad = first ? codes[first.index] : undefined;
  if (!bad) return { key, text: t('cart_err_coupon') };
  const reasons = first.reasons.map(r => t(couponReasonKey(r))).join('; ');
  return { key, text: t('cart_couponRefused', { code: bad, reasons }) };
}
