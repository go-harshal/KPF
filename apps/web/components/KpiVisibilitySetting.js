'use client';
// Which dashboard figures each role sees (PRD 16.1), chosen by the Super Admin. A ticked box shows the figure to that role. The server
// does the filtering; this screen saves only what is switched off, so a figure added later shows until somebody unticks it.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { LIMITED_ROLES, hiddenFrom } from '../lib/kpi-rules.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/KPI_ROLE_WIDGETS';

export default function KpiVisibilitySetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [data, setData] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const [list, current] = await Promise.all([apiGet('/admin/reports/kpi-catalogue'), apiGet(KEY)]);
      if (!live) return;
      if (!list.ok || (!current.ok && current.status !== 404)) return setData(false);
      setData({ kpis: list.page.items, hidden: current.ok ? current.data.value.hidden : {}, etag: current.etag });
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
    const f = new FormData(e.currentTarget);
    const value = hiddenFrom(data.kpis, (role, id) => f.getAll(role).includes(id));
    setBusy(true);
    setNote('');
    const res = await save(KEY, { value }, data.etag);
    setBusy(false);
    if (res.ok) {
      setData({ kpis: data.kpis, hidden: res.data.value.hidden, etag: res.etag });
      return setNote('saved');
    }
    if (res.code === 'STEP_UP_CANCELLED') return setNote('cancelled');
    return setNote(res.status === 412 || res.status === 409 ? 'changed' : 'failed');
  }

  if (data === undefined)
    return (
      <p role="status" className="card-loading">
        {t.users_loading}
      </p>
    );
  if (data === false)
    return (
      <p role="alert" className="form-error">
        {t.errDown}
      </p>
    );
  return (
    <>
      <form method="post" className="panel" onSubmit={submit} noValidate key={data.etag ?? 'new'} aria-labelledby="kv-h">
        <h2 id="kv-h">{t.kv_title}</h2>
        <p>{t.kv_help}</p>
        <div className="table-wrap" tabIndex={0} role="region" aria-labelledby="kv-h">
          <table className="table table--ticks">
            <thead>
              <tr>
                <th scope="col">{t.kv_figure}</th>
                {LIMITED_ROLES.map((role) => (
                  <th key={role} scope="col">
                    {t[`role_${role}`]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.kpis.map((k) => (
                <tr key={k.id}>
                  <th scope="row">{k.label[lang] ?? k.label.en}</th>
                  {LIMITED_ROLES.map((role) => (
                    <td key={role}>
                      {k.roles.includes(role) ? (
                        <input
                          type="checkbox"
                          name={role}
                          value={k.id}
                          defaultChecked={!data.hidden[role]?.includes(k.id)}
                          aria-label={`${k.label[lang] ?? k.label.en} — ${t[`role_${role}`]}`}
                        />
                      ) : (
                        <>
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">{t.kv_none}</span>
                        </>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {t.set_save}
        </button>
        <p
          role={note === 'saved' ? 'status' : 'alert'}
          ref={said}
          tabIndex={-1}
          className={note && note !== 'saved' ? 'form-error' : 'table-note'}
        >
          {note && t[`kv_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
