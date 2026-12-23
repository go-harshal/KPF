'use client';
// The customers an offer has been given to (screen A11): who has it, who gave it, when, and whether it was taken back; give the offer
// to customers; take an assignment back with a written reason. Only a published offer that has not ended can be given. A Marketing user
// gives an offer to one of their own customers at a time (the server lists only their customers and refuses more).
// Each give and each take-back carries its own Idempotency-Key, kept while nothing typed changes, so pressing twice cannot do it twice.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { fill } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { failureText, reasonText } from './CatalogueUi.js';
import TickList from './TickList.js';

const PAGE = 25;
const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

export default function OfferAssignments({
  lang,
  coupon,
  customers,
  customersState,
  customersCut,
  canAssign,
  canRevoke,
  oneAtATime,
  onClose,
}) {
  const t = messages[lang];
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [picked, setPicked] = useState([]);
  const [revoking, setRevoking] = useState(null); // { row, reason }
  const [problem, setProblem] = useState(null); // text
  const [done, setDone] = useState(null); // text
  const [busy, setBusy] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const attempt = useRef({ sig: '', key: '' });
  const panel = useRef(null);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/coupons/${encodeURIComponent(coupon.id)}/assignments${query({ limit: PAGE, cursor })}`);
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
    [coupon.id],
  );
  useEffect(() => {
    // Fetching when the offer changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);
  useEffect(() => {
    panel.current?.focus();
  }, []);

  const byId = new Map(customers.map((c) => [c.id, c]));
  const nameOf = (id) => byId.get(id)?.fullName ?? id;
  const already = new Set(rows.filter((r) => r.status === 'ACTIVE').map((r) => r.customerId));
  const choices = customers
    .filter((c) => c.status === 'ACTIVE' && !already.has(c.id))
    .map((c) => ({ id: c.id, label: c.fullName, detail: [c.businessName, c.email].filter(Boolean).join(' · ') }));

  async function give(e) {
    e.preventDefault();
    setProblem(null);
    setDone(null);
    if (picked.length === 0) {
      setProblem(t.offa_pick_one);
      return;
    }
    const body = { couponId: coupon.id, customerIds: picked };
    const sig = JSON.stringify(body);
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    setBusy(true);
    const res = await apiSend('POST', `/admin/coupons/${encodeURIComponent(coupon.id)}/assign`, body, {
      idempotencyKey: attempt.current.key,
    });
    setBusy(false);
    if (res.ok) {
      setDone(fill(t.offa_given, { n: picked.length }));
      setPicked([]);
      attempt.current = { sig: '', key: '' };
      await load(null);
      return;
    }
    if (res.status === 422 && res.errors?.length > 0) setProblem([...new Set(res.errors.map((x) => reasonText(t, x.message)))].join(' '));
    else setProblem(failureText(t, res));
  }

  async function takeBack(e) {
    e.preventDefault();
    const reason = revoking.reason.trim();
    if (reason.length < 3 || reason.length > 500) {
      setProblem(reasonText(t, 'REASON_LENGTH'));
      return;
    }
    const body = { reason };
    const sig = `${revoking.row.id}:${JSON.stringify(body)}`;
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    setBusy(true);
    setProblem(null);
    setDone(null);
    const res = await apiSend(
      'POST',
      `/admin/coupons/${encodeURIComponent(coupon.id)}/assignments/${encodeURIComponent(revoking.row.id)}/revoke`,
      body,
      { idempotencyKey: attempt.current.key },
    );
    setBusy(false);
    if (res.ok) {
      setDone(t.offa_revoked);
      setRevoking(null);
      attempt.current = { sig: '', key: '' };
      await load(null);
      return;
    }
    setProblem(res.status === 422 ? reasonText(t, 'REASON_LENGTH') : failureText(t, res));
  }

  const assignable = canAssign && coupon.status === 'PUBLISHED' && (!coupon.validUntil || Date.parse(coupon.validUntil) > openedAt);
  return (
    <section className="panel" aria-labelledby="offa-h">
      <h2 id="offa-h" ref={panel} tabIndex={-1}>
        {fill(t.offa_title, { name: coupon.name?.[lang] ?? coupon.name?.en ?? '' })}
      </h2>
      <div role={problem ? 'alert' : 'status'} aria-live="polite">
        {problem && <p className="form-error">{problem}</p>}
        {done && <p>{done}</p>}
      </div>

      {/* the give form waits for the list below, so a customer who already has the offer is not offered again */}
      {assignable && state === 'ready' && (
        <form method="post" onSubmit={give} noValidate>
          <TickList
            id="offa-pick"
            legend={t.offa_give}
            hint={oneAtATime ? t.offa_give_one : t.offa_give_help}
            items={choices}
            selected={picked}
            onChange={(v) => {
              setPicked(v);
              setProblem(null);
            }}
            single={oneAtATime}
            lang={lang}
            loading={customersState === 'loading'}
            cut={customersCut}
          />
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.cf_saving : t.offa_give_button}
            </button>
          </div>
        </form>
      )}
      {canAssign && !assignable && <p>{t.offa_not_assignable}</p>}

      {revoking && (
        <form method="post" onSubmit={takeBack} noValidate className="panel">
          <h3>{fill(t.offa_revoke_title, { name: nameOf(revoking.row.customerId) })}</h3>
          <label>
            {t.offa_revoke_reason}
            <textarea
              rows={3}
              maxLength={500}
              value={revoking.reason}
              onChange={(e) => setRevoking((r) => ({ ...r, reason: e.target.value }))}
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {t.offa_revoke_confirm}
            </button>
            <button type="button" className="button--secondary" onClick={() => setRevoking(null)} disabled={busy}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      <h3>{t.offa_list}</h3>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.offa_none}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.cf_no_access}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.cf_load_failed}
        </p>
      )}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.offa_list}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.offa_col_customer}</th>
                <th scope="col">{t.offa_col_by}</th>
                <th scope="col">{t.offa_col_when}</th>
                <th scope="col">{t.offa_col_status}</th>
                {canRevoke && <th scope="col">{t.prc_col_actions}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{nameOf(r.customerId)}</th>
                  <td>{r.assignedBy?.displayName ?? '-'}</td>
                  <td>{r.assignedAt ? formatWhen(r.assignedAt, lang) : '-'}</td>
                  <td>
                    {t[`offa_status_${r.status}`] ?? r.status}
                    {r.status === 'REVOKED' && (
                      <span className="table-note">
                        {' '}
                        · {r.revokedAt ? formatWhen(r.revokedAt, lang) : ''}
                        {r.revokeReason ? ` · ${r.revokeReason}` : ''}
                      </span>
                    )}
                  </td>
                  {canRevoke && (
                    <td>
                      {r.status === 'ACTIVE' && (
                        <button
                          type="button"
                          className="button--secondary"
                          onClick={() => {
                            setRevoking({ row: r, reason: '' });
                            setProblem(null);
                            setDone(null);
                          }}
                          disabled={busy}
                        >
                          {t.offa_revoke}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="actions">
        {next && (
          <button type="button" className="button--secondary" onClick={() => load(next)}>
            {t.cf_load_more}
          </button>
        )}
        <button type="button" className="button--secondary" onClick={onClose}>
          {t.offa_close}
        </button>
      </div>
    </section>
  );
}
