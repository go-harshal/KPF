'use client';
// The support policy (PRD 18.3), set by the Super Admin: when an unresolved request moves up a level by itself, how long a resolved
// one may be reopened, and whether only working hours count. Nothing is built in; until it is saved, none of this happens (D-0278).
import { useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { TARGET_PRIORITIES, WEEK, checkPolicyForm } from '../lib/ticket-rules.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/TICKET_POLICY';

export default function TicketPolicySetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | number | hours | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const [useHours, setUseHours] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) {
        setSaved({ value: res.data.value, etag: res.etag });
        setUseHours(Boolean(res.data.value.workingHours));
      } else setSaved(res.status === 404 ? { value: {} } : false);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (note && note !== 'saved') said.current?.focus();
  }, [note]);

  async function submit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const checked = checkPolicyForm((name) => form.get(name), form.getAll('days'));
    if (!checked.ok) return setNote(checked.problem);
    setBusy(true);
    setNote('');
    const res = await save(KEY, { value: checked.value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ value: res.data.value, etag: res.etag });
      return setNote('saved');
    }
    if (res.code === 'STEP_UP_CANCELLED') return setNote('cancelled');
    return setNote(res.status === 412 || res.status === 409 ? 'changed' : 'failed');
  }

  if (saved === undefined)
    return (
      <p role="status" className="card-loading">
        {t.users_loading}
      </p>
    );
  if (saved === false)
    return (
      <p role="alert" className="form-error">
        {t.errDown}
      </p>
    );
  const { escalateAfterHours = {}, reopen = {}, workingHours = null, escalationSince = null } = saved.value;
  const number = (name, label, max, value) => (
    <label>
      {label}
      <input type="number" inputMode="numeric" min={1} max={max} name={name} defaultValue={value ?? ''} />
    </label>
  );
  return (
    <>
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved.etag ?? 'new'} aria-labelledby="tp-h">
        <h2 id="tp-h">{t.tp_title}</h2>
        <p>{t.tp_help}</p>
        {escalationSince && <p className="table-note">{t.tp_since.replace('{when}', formatWhen(escalationSince, lang))}</p>}
        {TARGET_PRIORITIES.map((priority) => (
          <fieldset key={priority}>
            <legend>{t[`tprio_${priority}`]}</legend>
            {number(`${priority}_L2`, t.tp_toL2, 720, escalateAfterHours[priority]?.L2)}
            {number(`${priority}_L3`, t.tp_toL3, 720, escalateAfterHours[priority]?.L3)}
          </fieldset>
        ))}
        <fieldset>
          <legend>{t.tp_reopen}</legend>
          {number('staffDays', t.tp_staffDays, 365, reopen.staffDays)}
          {number('customerDays', t.tp_customerDays, 90, reopen.customerDays)}
        </fieldset>
        <fieldset>
          <legend>{t.tp_hoursLegend}</legend>
          <label className="check">
            <input type="checkbox" name="useHours" checked={useHours} onChange={(e) => setUseHours(e.target.checked)} />
            {t.tp_useHours}
          </label>
          {useHours && (
            <>
              {WEEK.map((day) => (
                <label key={day} className="check">
                  <input type="checkbox" name="days" value={day} defaultChecked={workingHours?.days.includes(day) ?? false} />
                  {t[`tp_${day}`]}
                </label>
              ))}
              <label>
                {t.tp_from}
                <input type="time" name="from" defaultValue={workingHours?.from ?? ''} />
              </label>
              <label>
                {t.tp_to}
                <input type="time" name="to" defaultValue={workingHours?.to ?? ''} />
              </label>
              <label className="check">
                <input type="checkbox" name="skipClosedDays" defaultChecked={workingHours?.skipClosedDays ?? false} />
                {t.tp_skip}
              </label>
            </>
          )}
        </fieldset>
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {t.set_save}
        </button>
        <p
          role={note === 'saved' ? 'status' : 'alert'}
          ref={said}
          tabIndex={-1}
          className={note && note !== 'saved' ? 'form-error' : 'table-note'}
        >
          {note && t[`tp_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
