'use client';
// A search box for a staff list (D-0253). The search runs when the form is sent; an empty box shows everything again.
import { useState } from 'react';
import { messages } from '../lib/i18n.js';

export default function SearchBox({ lang, label, onSearch }) {
  const t = messages[lang];
  const [text, setText] = useState('');
  const [short, setShort] = useState(false);

  function submit(e) {
    e.preventDefault();
    const value = text.trim();
    if (value.length === 1) return setShort(true);
    setShort(false);
    onSearch(value);
  }

  return (
    <form method="post" className="filters" role="search" onSubmit={submit}>
      <label>
        {label}
        <input type="search" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} />
      </label>
      <button type="submit">{t.srch_go}</button>
      {short && (
        <p role="alert" className="form-error">
          {t.srch_short}
        </p>
      )}
    </form>
  );
}
