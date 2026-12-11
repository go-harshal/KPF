'use client';
// A list to tick from (products, PIN codes, customers): a filter box above a short scrolling list of check boxes (or radio buttons when
// only one may be chosen). What is ticked is kept by id, so an id that is not in the loaded list (the list is cut at 500) still shows,
// by its id, and can still be unticked. The server checks every id.
import { useState } from 'react';
import { fill } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { reasonText } from './CatalogueUi.js';

const SHOWN = 100;

export default function TickList({
  id,
  legend,
  hint,
  items,
  selected,
  onChange,
  single = false,
  lang,
  problems = [],
  loading = false,
  cut = false,
}) {
  const t = messages[lang];
  const [text, setText] = useState('');
  const needle = text.trim().toLowerCase();
  const known = new Set(items.map((i) => i.id));
  const rows = [...items, ...selected.filter((s) => !known.has(s)).map((s) => ({ id: s, label: s, detail: '' }))];
  const visible = rows.filter((r) => needle === '' || `${r.label} ${r.detail}`.toLowerCase().includes(needle));
  const shown = visible.slice(0, SHOWN);
  const toggle = (rowId) => {
    if (single) onChange(selected.includes(rowId) ? [] : [rowId]);
    else onChange(selected.includes(rowId) ? selected.filter((s) => s !== rowId) : [...selected, rowId]);
  };
  const described = [hint ? `${id}-hint` : null, problems.length > 0 ? `${id}-err` : null].filter(Boolean).join(' ') || undefined;
  return (
    <fieldset aria-describedby={described} id={id}>
      <legend>{legend}</legend>
      {hint && (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
      <label htmlFor={`${id}-filter`}>{t.off_pick_filter}</label>
      <input id={`${id}-filter`} type="search" value={text} onChange={(e) => setText(e.target.value)} />
      <p className="table-note" role="status" aria-live="polite">
        {loading ? t.users_loading : fill(t.off_pick_count, { n: selected.length })}
        {cut && ` ${t.off_pick_cut}`}
      </p>
      {!loading && rows.length === 0 && <p>{t.off_pick_empty}</p>}
      <ul className="tick-list">
        {shown.map((r) => (
          <li key={r.id}>
            <label className="check">
              <input
                type={single ? 'radio' : 'checkbox'}
                name={single ? id : undefined}
                checked={selected.includes(r.id)}
                onChange={() => toggle(r.id)}
                onClick={single ? () => selected.includes(r.id) && toggle(r.id) : undefined}
              />
              <span>
                {r.label}
                {r.detail && <span className="table-note"> · {r.detail}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {visible.length > shown.length && <p className="table-note">{fill(t.off_pick_more, { n: visible.length - shown.length })}</p>}
      <div id={`${id}-err`}>
        {problems.map((p) => (
          <p key={p.reason} role="alert" className="form-error">
            {reasonText(t, p.reason)}
          </p>
        ))}
      </div>
    </fieldset>
  );
}
