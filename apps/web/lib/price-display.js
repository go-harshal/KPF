// How a price rule is written in a table cell: the price (or the price bands) and the time it covers.
// Money stays in whole paise until the very last step (formatPaise); nothing here is floating point.
import { formatWhen } from './api-client.js';
import { fill, formatPaise } from './format.js';

/** "₹250.00 per KG", or "1 to 10 KG: ₹260.00; 10 KG and more: ₹250.50". */
export function rateText(t, rule, lang) {
  const unit = rule.unitCode ?? '';
  if (Array.isArray(rule.quantitySlabs) && rule.quantitySlabs.length > 0) {
    return rule.quantitySlabs
      .map((s) =>
        s.maximumQuantity === undefined || s.maximumQuantity === null
          ? fill(t.prc_band_open, { min: s.minimumQuantity, unit, price: formatPaise(s.unitPricePaise, lang) })
          : fill(t.prc_band_range, { min: s.minimumQuantity, max: s.maximumQuantity, unit, price: formatPaise(s.unitPricePaise, lang) }),
      )
      .join('; ');
  }
  return fill(t.prc_rate_flat, { price: formatPaise(rule.unitPricePaise, lang), unit });
}

/** "20 Dec 2026, 9:30 am to 20 Jan 2027, 9:30 am", or "From 20 Dec 2026, 9:30 am, no end time" (India time). */
export function windowText(t, rule, lang) {
  const from = formatWhen(rule.effectiveFrom, lang);
  return rule.effectiveTo ? fill(t.prc_window, { from, to: formatWhen(rule.effectiveTo, lang) }) : fill(t.prc_window_open, { from });
}
