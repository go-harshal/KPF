'use client';
// What one staff member is restricted from (PRD 6.3; D-0268). Only takes access away: view only, or no access, per area. The API
// decides who may change what; a 403 or 404 on reading means this person may not, and nothing is shown.
import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

export default function UserRestrictions({ lang, id }) {
  const t = messages[lang];
  const url = `/admin/users/${encodeURIComponent(id)}/permissions`;
  const [data, setData] = useState(null);
  const [chosen, setChosen] = useState({});
  const [reason, setReason] = useState('');
  const [note, setNote] = useState(''); // '' | saved | reason | changed | locked | cancelled | failed
  const [busy, setBusy] = useState(false);
  const { guard, panel: stepUp } = useStepUp(lang);

  const show = useCallback((next) => {
    setData(next);
    setChosen(Object.fromEntries(next.restrictions.map((r) => [r.area, r.access])));
  }, []);
  const load = useCallback(async () => {
    const res = await apiGet(url);
    if (res.ok) show(res.data);
  }, [url, show]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (!data || data.areas.length === 0) return null;
  const setBy = Object.fromEntries(data.restrictions.map((r) => [r.area, r.setByRole]));

  function submit(e) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 5 || text.length > 500) return setNote('reason');
    setNote('');
    setBusy(true);
    const restrictions = data.areas.filter((a) => chosen[a.area]).map((a) => ({ area: a.area, access: chosen[a.area] }));
    guard(
      () => apiSend('PUT', url, { restrictions, reason: text, expectedVersion: data.version }),
      (res) => {
        setBusy(false);
        if (res.ok) {
          show(res.data);
          setReason('');
          return setNote('saved');
        }
        if (res.status === 412) {
          load();
          return setNote('changed');
        }
        if (res.status === 403) return setNote(res.code === 'STEP_UP_CANCELLED' ? 'cancelled' : 'locked');
        setNote('failed');
      },
    );
  }

  return (
    <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="ur-h">
      <h2 id="ur-h">{t.ur_title}</h2>
      <p>{t.ur_help}</p>
      {data.areas.map((a) => (
        <label key={a.area}>
          {t[`area_${a.area}`] ?? a.area}
          <select
            name={a.area}
            value={chosen[a.area] ?? ''}
            disabled={a.locked}
            onChange={(e) => {
              setChosen((c) => ({ ...c, [a.area]: e.target.value }));
              setNote('');
            }}
          >
            <option value="">{t.ur_asRole}</option>
            {a.changes && <option value="VIEW_ONLY">{t.ur_viewOnly}</option>}
            <option value="NONE">{t.ur_none}</option>
          </select>
          {a.locked && <span className="table-note">{setBy[a.area] === 'SUPER_ADMIN' ? t.ur_bySuper : t.ur_locked}</span>}
        </label>
      ))}
      <label>
        {t.custd_reason}
        <textarea value={reason} rows={2} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="submit" disabled={busy} aria-disabled={busy}>
        {t.set_save}
      </button>
      <p role={note === 'saved' ? 'status' : 'alert'} className={note && note !== 'saved' ? 'form-error' : 'table-note'}>
        {note && t[`ur_msg_${note}`]}
      </p>
      {stepUp}
    </form>
  );
}
