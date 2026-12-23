'use client';
// Details the customer cannot change (PRD 7.5: mobile number, business name), and the address on a rejected sign-up, which the
// Super Admin corrects before approving it (PRD 7.4; D-0269). A reason is required and recorded.
import { useEffect, useState } from 'react';
import { apiGetAll, apiSend } from '../lib/api-client.js';
import { checkCorrection } from '../lib/correction-rules.js';
import { PLACE_LEVELS, choosePlace } from '../lib/draft-rules.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

const EMPTY = Object.fromEntries(
  ['mobile', 'businessName', 'addressLine1', 'addressLine2', 'landmark', 'reason', ...PLACE_LEVELS.map((l) => l.key)].map((k) => [k, '']),
);
const nameOf = (p, lang) => p.name?.[lang] || p.name?.en || p.code;

export default function CustomerAccountDetails({ lang, id, customer, isSuper, onSaved }) {
  const t = messages[lang];
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [places, setPlaces] = useState({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const { guard, panel: stepUp } = useStepUp(lang);
  const withAddress = isSuper && customer.status === 'REJECTED';

  const { stateId, districtId, talukaId, villageCityId } = form;
  useEffect(() => {
    if (!open || !withAddress) return undefined;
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
  }, [open, withAddress, stateId, districtId, talukaId, villageCityId]);

  const set = (name, value) => {
    setForm((f) => (PLACE_LEVELS.some((l) => l.key === name) ? choosePlace(f, name, value) : { ...f, [name]: value }));
    setProblem('');
  };

  function submit(e) {
    e.preventDefault();
    const checked = checkCorrection(form, { version: customer.version, withAddress });
    if (checked.problem) return setProblem(checked.problem);
    const { body } = checked;
    setProblem('');
    setBusy(true);
    guard(
      () => apiSend('POST', `/admin/customers/${encodeURIComponent(id)}/account-details`, body),
      (res) => {
        setBusy(false);
        if (res.ok) {
          setOpen(false);
          setForm(EMPTY);
          return onSaved(res.data, res.etag);
        }
        if (res.status === 409 && res.code === 'MOBILE_IN_USE') return setProblem('cad_inUse');
        if (res.status === 412) return setProblem('cad_changed');
        if (res.status === 422) return setProblem(body.address ? 'cad_notServed' : 'cad_failed');
        if (res.status === 403) return setProblem(res.code === 'STEP_UP_CANCELLED' ? 'cad_cancelled' : 'cad_denied');
        setProblem('cad_failed');
      },
    );
  }

  const box = (name, label, max, type = 'text') => (
    <label>
      {label}
      <input type={type} value={form[name]} maxLength={max} onChange={(e) => set(name, e.target.value)} />
    </label>
  );

  if (!open)
    return (
      <div className="actions">
        <button type="button" className="button--secondary" onClick={() => setOpen(true)}>
          {t.cad_open}
        </button>
      </div>
    );
  return (
    <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="cad-h">
      <h2 id="cad-h">{t.cad_title}</h2>
      <p>{withAddress ? t.cad_helpRejected : t.cad_help}</p>
      {box('mobile', t.cad_newMobile, 13, 'tel')}
      {box('businessName', t.cad_newBusiness, 150)}
      {withAddress && (
        <fieldset>
          <legend>{t.cad_addressTitle}</legend>
          {PLACE_LEVELS.map((level) => (
            <label key={level.key}>
              {t[`asg_f_${level.key}`]}
              <select
                name={level.key}
                value={form[level.key]}
                disabled={Boolean(level.parent) && !form[level.parent]}
                onChange={(e) => set(level.key, e.target.value)}
              >
                <option value="">{t.prc_f_choose}</option>
                {(places[level.key] ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {level.key === 'pinCodeId' ? `${p.code} ${nameOf(p, lang)}` : nameOf(p, lang)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {box('addressLine1', t.asg_f_addressLine1, 200)}
          {box('addressLine2', t.asg_f_addressLine2, 200)}
          {box('landmark', t.asg_f_landmark, 150)}
        </fieldset>
      )}
      <label>
        {t.custd_reason}
        <textarea value={form.reason} rows={2} maxLength={500} onChange={(e) => set('reason', e.target.value)} />
      </label>
      {problem && (
        <p role="alert" className="form-error">
          {t[problem]}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {t.set_save}
        </button>
        <button type="button" className="button--secondary" onClick={() => setOpen(false)}>
          {t.cad_close}
        </button>
      </div>
      {stepUp}
    </form>
  );
}
