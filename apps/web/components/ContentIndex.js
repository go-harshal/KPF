'use client';
// Content (screen A13), the first page: the two texts the customer app reads, and a box to open any other content key.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cleanKey, KNOWN_KEYS } from '../lib/content-rules.js';
import { messages } from '../lib/i18n.js';

export default function ContentIndex({ lang }) {
  const t = messages[lang];
  const router = useRouter();
  const input = useRef(null);
  const [problem, setProblem] = useState(false);

  function open(e) {
    e.preventDefault();
    const key = cleanKey(input.current.value);
    if (!key) {
      setProblem(true);
      input.current.focus();
      return;
    }
    router.push(`/portal/content/${encodeURIComponent(key)}`);
  }

  return (
    <section aria-labelledby="cms-h">
      <h1 id="cms-h">{t.cms_title}</h1>
      <p>{t.cms_intro}</p>
      <h2>{t.cms_known}</h2>
      <p>{t.cms_known_help}</p>
      <ul className="plain-list">
        {KNOWN_KEYS.map((key) => (
          <li key={key}>
            <Link href={`/portal/content/${key}`}>{t[`cms_key_${key}`]}</Link> <code>{key}</code>
          </li>
        ))}
      </ul>
      <form method="post" className="panel" onSubmit={open} noValidate>
        <h2>{t.cms_open}</h2>
        <label>
          {t.cms_open_label}
          <input
            ref={input}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={64}
            aria-describedby="cms-open-help"
            aria-invalid={problem ? 'true' : undefined}
            onChange={() => setProblem(false)}
          />
        </label>
        <p id="cms-open-help" className="table-note">
          {t.cms_open_help}
        </p>
        {problem && (
          <p role="alert" className="form-error">
            {t.cms_key_bad}
          </p>
        )}
        <button type="submit">{t.cms_open_go}</button>
      </form>
    </section>
  );
}
