'use client';
// Staff users list (screen A03). Server-side filtering and cursor paging: the page asks the API for 25 at a time and never holds
// the whole list. Each name opens the account page; "Invite a staff member" (Super Admin, General Manager) opens the invitation form (D-0188).
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

const ROLES = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'];
const STATUSES = [
  'ACTIVE',
  'PENDING_ACTIVATION',
  'SUSPENDED',
  'DEACTIVATED',
  'PENDING_APPROVAL',
  'PENDING_EMAIL_VERIFICATION',
  'REJECTED',
  'DRAFT',
];
const STATUS_TONE = { ACTIVE: 'success', SUSPENDED: 'warning', DEACTIVATED: 'danger', REJECTED: 'danger' };
const PAGE = 25;

export default function UsersList({ lang, canInvite = false }) {
  const t = messages[lang];
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current; // an older answer must never overwrite a newer one
      const res = await apiGet(`/admin/users${query({ role, status, limit: PAGE, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) {
        setState(res.status === 403 ? 'denied' : 'failed');
        return;
      }
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      setState('ready');
    },
    [role, status],
  );

  useEffect(() => {
    // Fetching on change is the point of an effect here; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  const change = (setter) => (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setter(e.target.value);
  };

  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }

  return (
    <section aria-labelledby="users-h">
      <h1 id="users-h">{t.users_title}</h1>
      <p>{t.users_intro}</p>
      {canInvite && (
        <p>
          <Link href="/portal/users/new" className="button--link">
            {t.sf_add}
          </Link>
        </p>
      )}
      <div className="filters">
        <label>
          {t.users_filterRole}
          <select value={role} onChange={change(setRole)}>
            <option value="">{t.users_any}</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t[`role_${r}`]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.users_filterStatus}
          <select value={status} onChange={change(setStatus)}>
            <option value="">{t.users_any}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`status_${s}`]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.users_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.users_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={() => load(null)}>
            {t.retry}
          </button>
        </p>
      )}

      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.users_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.users_name}</th>
                <th scope="col">{t.users_email}</th>
                <th scope="col">{t.users_mobile}</th>
                <th scope="col">{t.users_role}</th>
                <th scope="col">{t.users_status}</th>
                <th scope="col">{t.users_created}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <th scope="row">
                    <Link href={`/portal/users/${u.id}`}>{u.fullName || u.email}</Link>
                  </th>
                  <td>{u.email}</td>
                  <td>{u.mobileMasked ?? '-'}</td>
                  <td>{u.managementRole ? (t[`role_${u.managementRole}`] ?? u.managementRole) : '-'}</td>
                  <td>
                    <span className={`status status--${STATUS_TONE[u.status] ?? 'info'}`}>{t[`status_${u.status}`] ?? u.status}</span>
                    {u.status === 'PENDING_ACTIVATION' && (
                      <div className="hint">
                        {u.activationExpiresAt ? t.sf_linkUntil.replace('{when}', formatWhen(u.activationExpiresAt, lang)) : t.sf_linkNone}
                      </div>
                    )}
                  </td>
                  <td>{formatWhen(u.createdAt, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button type="button" onClick={more} disabled={busyMore} aria-disabled={busyMore}>
          {busyMore ? t.users_loading : t.users_more}
        </button>
      )}
    </section>
  );
}
