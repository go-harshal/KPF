// The reject file of an import (PRD 19.1 step 7; D-0299): the refused rows as they were written, with the line number and why.
// Made in the browser from the file the person chose, so the rows never make a second trip. Correct it and import it again: the
// two added columns are simply not chosen.
import { parseCsv } from '@kpf/shared/geography-rules';

// A cell a spreadsheet would run as a formula is written as text.
const safe = (v) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
const row = (cells) => cells.map((v) => cell(safe(String(v)))).join(',');

/**
 * text: the chosen CSV. errors: [{ line, field, code }] from the check. why(error) gives the words.
 * Returns the reject CSV, or null when no refused row can be picked out (a fault of the whole file).
 */
export function rejectFile(text, errors, why) {
  const reasons = new Map();
  for (const er of errors) if (er.line > 0) reasons.set(er.line, [...(reasons.get(er.line) ?? []), why(er)]);
  if (reasons.size === 0) return null;
  let records;
  try {
    records = parseCsv(text).filter((r) => !(r.cells.length === 1 && r.cells[0].trim() === ''));
  } catch {
    return null;
  }
  const [head, ...rows] = records;
  const refused = rows.filter((r) => reasons.has(r.line));
  if (refused.length === 0) return null;
  const lines = [row([...head.cells, 'line', 'problem'])];
  for (const r of refused) {
    const cells = head.cells.map((_, i) => r.cells[i] ?? '');
    lines.push(row([...cells, r.line, reasons.get(r.line).join('; ')]));
  }
  return `\ufeff${lines.join('\r\n')}\r\n`; // the mark lets Excel show Hindi correctly
}
