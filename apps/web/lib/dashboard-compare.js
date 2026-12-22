import { fill } from './format.js';

/**
 * How a figure moved since the earlier period, in words so that nothing depends on an arrow or a colour (PRD 16.3; D-0301).
 * A percentage figure moves by points. A rise from zero has no percentage.
 */
export function changeText({ value, previous, format }, t) {
  if (value === previous) return t.dash_same;
  const word = value > previous ? t.dash_up : t.dash_down;
  const gap = Math.abs(value - previous);
  if (format === 'PERCENT') return fill(t.dash_points, { word, n: Math.round(gap * 10) / 10 });
  if (previous === 0) return word;
  return `${word} ${Math.round((gap * 100) / Math.abs(previous))}%`;
}
