'use client';
// Assisted sign-up (PRD 7.3; screen A04, second part). Staff write a draft with the customer present, then make a one-time link that
// the customer opens on their own phone to check the details, confirm the email address, accept the Terms and choose a password.
// Staff never see or type that password. Marketing sees only its own drafts and may only use its assigned PIN codes (the API decides).
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiGetAll, apiSend, formatWhen, newKey } from '../lib/api-client.js';
import { quoted } from '../lib/catalogue-form.js';
import { PLACE_LEVELS, canIssueLink, canRevokeLink, checkDraftForm, choosePlace, draftToForm, emptyDraft } from '../lib/draft-rules.js';
import { messages } from '../lib/i18n.js';
import { CUSTOMER_TYPES } from '../lib/price-form.js';

const TEXT_BOXES = [
  ['fullName', 'text', 120],
  ['businessName', 'text', 150],
  ['mobile', 'tel', 16],
  ['alternateMobile', 'tel', 16],
  ['email', 'email', 254],
  ['gstin', 'text', 15],
];
const ADDRESS_BOXES = [
  ['addressLine1', 'text', 200],
  ['addressLine2', 'text', 200],
  ['landmark', 'text', 150],
];

export default function AssistedSignup({ lang, canWrite = false }) {
  const t = messages[lang];
  const [drafts, setDrafts] = useState(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(null); // { id|null, version }
  const [form, setForm] = useState(emptyDraft());
  const [places, setPlaces] = useState({});
  const [problems, setProblems] = useState([]);
  const [message, setMessage] = useState(null); // { good, text }
  const [busy, setBusy] = useState(false);
  const [handoff, setHandoff] = useState(null); // { id, state, expiresAt, url }
  const [reason, setReason] = useState('');
  const panel = useRef(null);

  const load = useCallback(async () => {
    const items = await apiGetAll('/admin/onboarding/drafts', {});
    setFailed(!items);
    if (items) setDrafts(items);
  }, []);
  useEffect(() => {
    // Loading once is the point of this effect; the setters run after the answers arrive.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useEffect(() => {
    if (editing || handoff) panel.current?.focus();
  }, [editing, handoff?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The places under each chosen place, read one level at a time.
  const { stateId, districtId, talukaId, villageCityId } = form;
  const open = editing !== null;
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    const parents = { stateId, districtId, talukaId, villageCityId };
    (async () => {
      const next = {};
      for (const level of PLACE_LEVELS) {
        if (level.parent && !parents[level.parent]) continue;
        next[level.key] = (await apiGetAll(level.path, level.parent ? { [level.parent]: parents[level.parent] } : {})) ?? [];
      }
      if (live) setPlaces(next);
    })();
    return () => {
      live = false;
    };
  }, [open, stateId, districtId, talukaId, villageCityId]);

  const set = (name, value) => {
    setForm((f) => ({ ...f, [name]: value }));
    setProblems([]);
  };

  function start(draft) {
    setMessage(null);
    setProblems([]);
    setHandoff(null);
    setEditing(draft ? { id: draft.id, version: draft.version } : { id: null, version: null });
    setForm(draft ? draftToForm(draft) : emptyDraft());
  }

  const refusal = (res) => t[`asg_err_${res.code}`] ?? t.errDown;

  async function save(e) {
    e.preventDefault();
    const checked = checkDraftForm(form);
    if (!checked.ok) return setProblems(checked.problems);
    setBusy(true);
    setMessage(null);
    const res =
      editing.id === null
        ? await apiSend('POST', '/admin/onboarding/drafts', checked.body)
        : await apiSend('PATCH', `/admin/onboarding/drafts/${encodeURIComponent(editing.id)}`, checked.body, {
            ifMatch: quoted(editing.version),
          });
    setBusy(false);
    if (!res.ok) return setMessage({ good: false, text: refusal(res) });
    setEditing(null);
    setMessage({ good: true, text: t.asg_saved });
    return load();
  }

  async function showLink(id) {
    setMessage(null);
    setEditing(null);
    setReason('');
    const res = await apiGet(`/admin/onboarding/drafts/${encodeURIComponent(id)}/handoff`);
    if (!res.ok) return setMessage({ good: false, text: refusal(res) });
    return setHandoff({ id, state: res.data.state, expiresAt: res.data.expiresAt, url: null });
  }

  async function issue() {
    setBusy(true);
    const res = await apiSend(
      'POST',
      `/admin/onboarding/drafts/${encodeURIComponent(handoff.id)}/handoff`,
      {},
      {
        idempotencyKey: newKey(),
      },
    );
    setBusy(false);
    if (!res.ok) return setMessage({ good: false, text: refusal(res) });
    return setHandoff({ id: handoff.id, state: 'ACTIVE', expiresAt: res.data.expiresAt, url: res.data.url });
  }

  async function revoke(e) {
    e.preventDefault();
    if (reason.trim().length < 3) return setMessage({ good: false, text: t.asg_reasonShort });
    setBusy(true);
    const res = await apiSend(
      'POST',
      `/admin/onboarding/drafts/${encodeURIComponent(handoff.id)}/handoff/revoke`,
      { reason: reason.trim() },
      { idempotencyKey: newKey() },
    );
    setBusy(false);
    if (!res.ok) return setMessage({ good: false, text: refusal(res) });
    setMessage({ good: true, text: t.asg_revoked });
    return showLink(handoff.id);
  }

  const copy = () => navigator.clipboard?.writeText(handoff.url).then(() => setMessage({ good: true, text: t.asg_copied }));
  const nameOf = (place) => place.name?.[lang] || place.name?.en || place.code;
  const bad = (name) => (problems.includes(name) ? 'true' : undefined);

  return (
    <section aria-labelledby="asg-h">
      <p>
        <Link href="/portal/onboarding">{t.asg_back}</Link>
      </p>
      <h1 id="asg-h">{t.asg_title}</h1>
      <p>{t.asg_intro}</p>
      <div role={message?.good ? 'status' : 'alert'}>{message && <p className={message.good ? '' : 'form-error'}>{message.text}</p>}</div>
      {failed && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={load}>
            {t.retry}
          </button>
        </p>
      )}
      {canWrite && !editing && (
        <div className="actions">
          <button type="button" onClick={() => start(null)}>
            {t.asg_new}
          </button>
        </div>
      )}

      {editing && (
        <form method="post" className="panel" onSubmit={save} noValidate aria-labelledby="asg-form-h">
          <h2 id="asg-form-h" ref={panel} tabIndex={-1}>
            {editing.id === null ? t.asg_new : t.asg_edit}
          </h2>
          {editing.id !== null && <p>{t.asg_again}</p>}
          {TEXT_BOXES.map(([name, type, max]) => (
            <div className="field" key={name}>
              <label htmlFor={`asg-${name}`}>{t[`asg_f_${name}`]}</label>
              <input
                id={`asg-${name}`}
                type={type}
                maxLength={max}
                autoComplete="off"
                value={form[name]}
                aria-invalid={bad(name)}
                onChange={(e) => set(name, e.target.value)}
              />
              {bad(name) && <p className="form-error">{t[`asg_p_${name}`]}</p>}
            </div>
          ))}
          <fieldset>
            <legend>{t.asg_types}</legend>
            {CUSTOMER_TYPES.map((type) => (
              <label key={type} className="check">
                <input
                  type="checkbox"
                  checked={form.types.includes(type)}
                  onChange={() => set('types', form.types.includes(type) ? form.types.filter((x) => x !== type) : [...form.types, type])}
                />
                {t[`ctype_${type}`]}
              </label>
            ))}
            {bad('types') && <p className="form-error">{t.asg_p_types}</p>}
          </fieldset>
          {PLACE_LEVELS.map((level) => (
            <div className="field" key={level.key}>
              <label htmlFor={`asg-${level.key}`}>{t[`asg_f_${level.key}`]}</label>
              <select
                id={`asg-${level.key}`}
                value={form[level.key]}
                disabled={Boolean(level.parent) && !form[level.parent]}
                onChange={(e) => {
                  setForm((f) => choosePlace(f, level.key, e.target.value));
                  setProblems([]);
                }}
              >
                <option value="">{t.prc_f_choose}</option>
                {(places[level.key] ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {level.key === 'pinCodeId' ? `${p.code} ${nameOf(p)}` : nameOf(p)}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {bad('place') && <p className="form-error">{t.asg_p_place}</p>}
          {ADDRESS_BOXES.map(([name, type, max]) => (
            <div className="field" key={name}>
              <label htmlFor={`asg-${name}`}>{t[`asg_f_${name}`]}</label>
              <input
                id={`asg-${name}`}
                type={type}
                maxLength={max}
                autoComplete="off"
                value={form[name]}
                aria-invalid={bad(name)}
                onChange={(e) => set(name, e.target.value)}
              />
              {bad(name) && <p className="form-error">{t[`asg_p_${name}`]}</p>}
            </div>
          ))}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.cf_saving : t.asg_save}
            </button>
            <button type="button" className="button--secondary" onClick={() => setEditing(null)}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      {handoff && (
        <div className="panel">
          <h2 ref={panel} tabIndex={-1}>
            {t.asg_linkTitle}
          </h2>
          <p>
            {t[`asg_state_${handoff.state}`] ?? handoff.state}
            {handoff.expiresAt && canRevokeLink(handoff.state) ? ` · ${t.asg_until} ${formatWhen(handoff.expiresAt, lang)}` : ''}
          </p>
          {handoff.url && (
            <>
              <p>{t.asg_linkHelp}</p>
              <label htmlFor="asg-url">{t.asg_linkLabel}</label>
              <input id="asg-url" type="text" readOnly value={handoff.url} onFocus={(e) => e.target.select()} />
              <button type="button" className="button--secondary" onClick={copy}>
                {t.asg_copy}
              </button>
            </>
          )}
          {canWrite && canIssueLink(handoff.state) && (
            <div className="actions">
              <button type="button" onClick={issue} disabled={busy}>
                {t.asg_issue}
              </button>
            </div>
          )}
          {canWrite && canRevokeLink(handoff.state) && (
            <form method="post" onSubmit={revoke} noValidate>
              <label htmlFor="asg-reason">{t.asg_reason}</label>
              <input id="asg-reason" type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              <button type="submit" className="button--secondary" disabled={busy}>
                {t.asg_revoke}
              </button>
            </form>
          )}
          <p>
            <button type="button" className="button--quiet" onClick={() => setHandoff(null)}>
              {t.asg_close}
            </button>
          </p>
        </div>
      )}

      {drafts === null && !failed && <p role="status">{t.users_loading}</p>}
      {drafts?.length === 0 && <p>{t.asg_none}</p>}
      {drafts?.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t.asg_f_fullName}</th>
              <th scope="col">{t.asg_f_businessName}</th>
              <th scope="col">{t.asg_f_mobile}</th>
              <th scope="col">{t.asg_started}</th>
              {canWrite && <th scope="col">{t.asg_actions}</th>}
            </tr>
          </thead>
          <tbody>
            {drafts.map((d) => (
              <tr key={d.id}>
                <th scope="row">{d.customer?.fullName}</th>
                <td>{d.customer?.businessName}</td>
                <td>{d.customer?.mobileMasked}</td>
                <td>{formatWhen(d.createdAt, lang)}</td>
                {canWrite && (
                  <td>
                    <button type="button" className="button--secondary" onClick={() => start(d)}>
                      {t.asg_edit}
                    </button>{' '}
                    <button type="button" onClick={() => showLink(d.id)}>
                      {t.asg_linkTitle}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
