'use client';
// Staff create a support ticket (A21; PRD 18.1; D-0247). It is internal: the customer named on it never sees it.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiSend, newKey } from '../lib/api-client.js';
import { loadAll } from '../lib/lookups.js';
import { TICKET_CATEGORIES, TICKET_PRIORITY_CHOICES, ticketBody } from '../lib/ticket-create.js';
import { messages } from '../lib/i18n.js';
import TicketFilePicker from './TicketFiles.js';

export default function NewTicket({ lang }) {
  const t = messages[lang];
  const router = useRouter();
  const [customers, setCustomers] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', category: TICKET_CATEGORIES[0], priority: 'NORMAL', customerId: '' });
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState('');
  const [categories, setCategories] = useState(TICKET_CATEGORIES);
  useEffect(() => {
    let live = true;
    apiGet('/contact').then((res) => {
      const saved = res.ok ? res.data.ticketCategories?.map((c) => c.en) : null;
      if (!live || !saved?.length) return;
      setCategories(saved);
      setForm((f) => ({ ...f, category: saved.includes(f.category) ? f.category : saved[0] }));
    });
    return () => {
      live = false;
    };
  }, []);
  // One key for one set of values, so pressing the button twice cannot make two tickets.
  const key = useRef(null);

  useEffect(() => {
    let live = true;
    loadAll('/admin/customers', {}).then((r) => {
      if (!live) return;
      setCustomers(r.items);
      setTruncated(r.truncated);
    });
    return () => {
      live = false;
    };
  }, []);

  const set = (name) => (e) => {
    const value = e.target.value;
    key.current = null;
    setForm((f) => ({ ...f, [name]: value }));
    setProblems([]);
    setFailure('');
  };

  async function submit(e) {
    e.preventDefault();
    const { body, problems: found } = ticketBody({ ...form, attachmentAssetIds: files.map((f) => f.id) });
    setProblems(found);
    if (!body) return;
    setBusy(true);
    setFailure('');
    key.current ??= newKey();
    const res = await apiSend('POST', '/admin/tickets', body, { idempotencyKey: key.current });
    if (res.ok) {
      router.push(`/portal/tickets/${encodeURIComponent(res.data.id)}`);
      return;
    }
    setBusy(false);
    setFailure(res.status === 403 ? 'denied' : res.status === 422 ? 'invalid' : 'failed');
  }

  return (
    <section aria-labelledby="newtk-h">
      <p>
        <Link href="/portal/tickets">{t.tkn_back}</Link>
      </p>
      <h1 id="newtk-h">{t.tkn_title}</h1>
      <p>{t.tkn_intro}</p>
      <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="newtk-h">
        <label>
          {t.tk_subject}
          <input type="text" value={form.title} onChange={set('title')} maxLength={160} autoComplete="off" />
        </label>
        <label>
          {t.tkn_details}
          <textarea value={form.description} onChange={set('description')} rows={5} maxLength={5000} />
        </label>
        <label>
          {t.tk_category}
          <select value={form.category} onChange={set('category')}>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.tk_priority}
          <select value={form.priority} onChange={set('priority')}>
            {TICKET_PRIORITY_CHOICES.map((p) => (
              <option key={p} value={p}>
                {t[`tprio_${p}`]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.tkn_customer}
          <select value={form.customerId} onChange={set('customerId')} disabled={customers === null}>
            <option value="">{t.tkn_noCustomer}</option>
            {(customers ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.businessName ? `${c.fullName} (${c.businessName})` : c.fullName}
              </option>
            ))}
          </select>
        </label>
        {truncated && <p className="table-note">{t.tkn_truncated}</p>}
        <TicketFilePicker
          lang={lang}
          files={files}
          onChange={(list) => {
            key.current = null;
            setFiles(list);
          }}
          onBusy={setSending}
        />
        {problems.length > 0 && (
          <ul className="reasons" role="alert">
            {problems.map((p) => (
              <li key={p}>{t[`tkn_problem_${p}`]}</li>
            ))}
          </ul>
        )}
        {failure && (
          <p role="alert" className="form-error">
            {t[`tkn_msg_${failure}`]}
          </p>
        )}
        <div className="actions">
          <button type="submit" disabled={busy || sending} aria-disabled={busy || sending}>
            {busy ? t.users_loading : t.tkn_create}
          </button>
        </div>
      </form>
    </section>
  );
}
