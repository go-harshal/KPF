'use client';
// Notifications set-up (A22), Super Admin only: the wording of each message, which channels each event uses, and the provider settings.
// Nothing here sends a message. The server refuses wording that uses a detail an event may not carry, and refuses to switch an event
// on until its wording is published in both languages for every channel it uses. Provider credentials are never typed here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { NOTIFY_CHANNELS, NOTIFY_EVENTS, NOTIFY_LANGUAGES } from '../lib/notify-events.js';
import {
  canSwitchOn,
  checkTemplate,
  eventByKey,
  indexTemplates,
  notifyFailure,
  routingBody,
  sameRoutes,
  slotState,
  starterPlan,
  suggestionFor,
  templateKey,
  toggleChannel,
  unpublishedReason,
} from '../lib/notify-rules.js';
import useStepUp from './use-step-up.js';

export default function NotificationsPanel({ lang }) {
  const t = messages[lang];
  const { guard, panel: stepUp } = useStepUp(lang);
  const [phase, setPhase] = useState('loading'); // loading | ready | failed
  const [templates, setTemplates] = useState(new Map());
  const [routing, setRouting] = useState(null); // { routes, version }
  const [routesDraft, setRoutesDraft] = useState([]);
  const [providers, setProviders] = useState([]);
  const [providerDraft, setProviderDraft] = useState({});
  const [event, setEvent] = useState(NOTIFY_EVENTS[0].key);
  const [channel, setChannel] = useState('IN_APP');
  const [language, setLanguage] = useState('en');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState({ area: '', kind: '', text: '' });
  const [busy, setBusy] = useState('');
  const bodyRef = useRef(null);
  const msgRef = useRef(null);
  const saved = templates.get(templateKey(event, channel, language));

  const load = useCallback(async () => {
    const [tp, rt, pv] = await Promise.all([
      apiGet('/admin/notification-templates'),
      apiGet('/admin/notification-routing'),
      apiGet('/admin/notification-providers'),
    ]);
    if (!tp.ok || !rt.ok || !pv.ok) return setPhase('failed');
    setTemplates(indexTemplates(tp.page?.items ?? tp.data?.items));
    setRouting(rt.data);
    setRoutesDraft(rt.data.routes);
    const list = pv.page?.items ?? pv.data?.items ?? [];
    setProviders(list);
    setProviderDraft(Object.fromEntries(list.map((p) => [p.channel, { enabled: p.enabled, senderIdRef: p.senderIdRef ?? '' }])));
    setPhase('ready');
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the saved set-up when the page opens
    load();
  }, [load]);

  // Choosing another event, channel or language shows what is saved for it.
  useEffect(() => {
    const row = templates.get(templateKey(event, channel, language));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the editor shows the saved text of the chosen slot
    setSubject(row?.subject ?? '');
    setText(row?.body ?? '');
    // only when the chosen slot changes, not on every save
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event, channel, language]);
  useEffect(() => {
    if (msg.text) msgRef.current?.focus();
  }, [msg]);

  const say = (area, kind, key, extra = '') => setMsg({ area, kind, text: `${t[key] ?? key}${extra}` });
  const dirty = (saved?.body ?? '') !== text || (saved?.subject ?? '') !== subject;
  const problems = checkTemplate(event, channel, { subject, body: text });
  const ev = eventByKey(event);

  async function saveTemplate() {
    if (problems.length) return say('wording', 'danger', 'nt_fixFirst');
    setBusy('save');
    const res = await apiSend('PUT', `/admin/notification-templates/${event}/${channel}/${language}`, {
      ...(subject.trim() ? { subject: subject.trim() } : {}),
      body: text,
      expectedVersion: saved?.version ?? 0,
    });
    setBusy('');
    if (!res.ok) return say('wording', 'danger', `nt_err_${notifyFailure(res.status, res.code)}`);
    setTemplates((m) => new Map(m).set(templateKey(event, channel, language), res.data));
    say('wording', 'success', 'nt_savedDraft');
  }
  async function publishTemplate() {
    setBusy('publish');
    const res = await apiSend('POST', `/admin/notification-templates/${event}/${channel}/${language}/publish`, {
      expectedVersion: saved.version,
    });
    setBusy('');
    if (!res.ok) return say('wording', 'danger', `nt_err_${notifyFailure(res.status, res.code)}`);
    setTemplates((m) => new Map(m).set(templateKey(event, channel, language), res.data));
    say('wording', 'success', 'nt_published');
  }
  function useSuggestion() {
    const s = suggestionFor(event, language);
    if (!s) return;
    setSubject(s.subject);
    setText(s.body);
    say('wording', 'info', 'nt_suggestionUsed');
  }
  function insert(name) {
    const el = bodyRef.current;
    const at = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? at;
    setText(`${text.slice(0, at)}{{${name}}}${text.slice(to)}`);
    el?.focus();
  }

  const routesChanged = routing && !sameRoutes(routesDraft, routing.routes);
  async function saveRouting() {
    setBusy('routing');
    const res = await apiSend('PUT', '/admin/notification-routing', routingBody(routesDraft, routing.version));
    setBusy('');
    if (!res.ok) {
      const un = unpublishedReason(res.errors?.[0]?.message);
      if (un) return say('routing', 'danger', 'nt_err_unpublishedFor', ` ${t[`nt_ch_${un.channel}`]}, ${t[`nt_lang_${un.language}`]}`);
      return say('routing', 'danger', `nt_err_${notifyFailure(res.status, res.code)}`);
    }
    setRouting(res.data);
    setRoutesDraft(res.data.routes);
    say('routing', 'success', 'nt_routingSaved');
  }

  const plan = routing ? starterPlan(templates, routing.routes) : null;
  async function useAllSuggestions() {
    setBusy('starter');
    const stop = async (res) => {
      await load();
      setBusy('');
      say('starter', 'danger', `nt_err_${notifyFailure(res.status, res.code)}`);
    };
    for (const w of plan.writes) {
      const path = `/admin/notification-templates/${w.event}/IN_APP/${w.language}`;
      const kept = await apiSend('PUT', path, { ...(w.subject ? { subject: w.subject } : {}), body: w.body, expectedVersion: 0 });
      if (!kept.ok) return stop(kept);
      const out = await apiSend('POST', `${path}/publish`, { expectedVersion: kept.data.version });
      if (!out.ok) return stop(out);
    }
    if (plan.switchedOn > 0) {
      const res = await apiSend('PUT', '/admin/notification-routing', routingBody(plan.routes, routing.version));
      if (!res.ok) return stop(res);
    }
    await load();
    setBusy('');
    say('starter', 'success', 'nt_starterDone');
  }

  function saveProvider(ch) {
    const d = providerDraft[ch];
    const current = providers.find((p) => p.channel === ch);
    setBusy(`provider-${ch}`);
    guard(
      () =>
        apiSend('PUT', `/admin/notification-providers/${ch}`, {
          enabled: d.enabled,
          ...(d.senderIdRef.trim() ? { senderIdRef: d.senderIdRef.trim() } : {}),
          expectedVersion: current?.version ?? 0,
        }),
      (res) => {
        setBusy('');
        if (!res.ok) return say('providers', 'danger', `nt_err_${notifyFailure(res.status, res.code)}`);
        setProviders((all) => all.map((p) => (p.channel === ch ? res.data : p)));
        say('providers', 'success', 'nt_providerSaved');
      },
    );
  }

  const notice = (area) =>
    msg.area === area && msg.text ? (
      <div ref={msgRef} tabIndex={-1} role="alert" className={msg.kind === 'danger' ? 'form-error' : 'notice'}>
        <p>{msg.text}</p>
      </div>
    ) : null;

  if (phase === 'loading') return <p>{t.users_loading}</p>;
  if (phase === 'failed')
    return (
      <div className="form-error" role="alert">
        <p>{t.nt_loadFailed}</p>
        <button type="button" onClick={load}>
          {t.retry}
        </button>
      </div>
    );

  return (
    <div>
      <h1>{t.nt_title}</h1>
      <p>{t.nt_intro}</p>
      <p className="hint">{t.nt_noSending}</p>

      {(plan.switchedOn > 0 || plan.writes.length > 0 || msg.area === 'starter') && (
        <section aria-labelledby="nt-starter">
          <h2 id="nt-starter">{t.nt_starter}</h2>
          <p>{t.nt_starterHelp}</p>
          {notice('starter')}
          {(plan.switchedOn > 0 || plan.writes.length > 0) && (
            <button type="button" onClick={useAllSuggestions} disabled={busy !== ''} aria-disabled={busy !== ''}>
              {busy === 'starter' ? t.nt_saving : t.nt_starterButton}
            </button>
          )}
        </section>
      )}

      <section aria-labelledby="nt-wording">
        <h2 id="nt-wording">{t.nt_wording}</h2>
        <div className="filters">
          <label>
            {t.nt_event}
            <select value={event} onChange={(e) => setEvent(e.target.value)}>
              {NOTIFY_EVENTS.map((e) => (
                <option key={e.key} value={e.key}>
                  {t[`nt_ev_${e.key}`]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.nt_channel}
            <select value={channel} onChange={(e) => setChannel(e.target.value)}>
              {NOTIFY_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {t[`nt_ch_${c}`]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.nt_language}
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              {NOTIFY_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {t[`nt_lang_${l}`]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>
          {t.nt_goesTo}: <strong>{t[`nt_aud_${ev.audience}`]}</strong>. {t.nt_state}: <strong>{t[`nt_state_${slotState(saved)}`]}</strong>
          {saved ? ` (${t.nt_version} ${saved.version})` : ''}
        </p>
        <label htmlFor="nt-subject">{channel === 'EMAIL' ? t.nt_subject : t.nt_title2}</label>
        <input id="nt-subject" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} lang={language} />
        <label htmlFor="nt-body">{t.nt_body}</label>
        <textarea
          id="nt-body"
          ref={bodyRef}
          rows={5}
          maxLength={4000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          lang={language}
          aria-describedby="nt-ph"
        />
        <p id="nt-ph">
          {t.nt_placeholders}:{' '}
          {ev.placeholders.map((n) => (
            <button key={n} type="button" className="button--quiet" onClick={() => insert(n)} aria-label={`${t.nt_insert} ${n}`}>
              {`{{${n}}}`}
            </button>
          ))}
        </p>
        {dirty && problems.length > 0 ? (
          <ul className="reasons">
            {problems.map((p) => (
              <li key={p}>{p.startsWith('PLACEHOLDER:') ? `${t.nt_chk_PLACEHOLDER} {{${p.slice(12)}}}` : t[`nt_chk_${p}`]}</li>
            ))}
          </ul>
        ) : null}
        {notice('wording')}
        <p>
          <button type="button" onClick={useSuggestion}>
            {t.nt_useSuggestion}
          </button>
          <button type="button" onClick={saveTemplate} disabled={!dirty || busy !== ''} aria-disabled={!dirty || busy !== ''}>
            {busy === 'save' ? t.nt_saving : t.nt_saveDraft}
          </button>
          <button
            type="button"
            onClick={publishTemplate}
            disabled={!saved || dirty || saved.status === 'PUBLISHED' || busy !== ''}
            aria-disabled={!saved || dirty || saved.status === 'PUBLISHED' || busy !== ''}
          >
            {busy === 'publish' ? t.nt_publishing : t.nt_publish}
          </button>
        </p>
        {dirty && saved ? <p className="hint">{t.nt_saveBeforePublish}</p> : null}
      </section>

      <section aria-labelledby="nt-routing">
        <h2 id="nt-routing">{t.nt_routing}</h2>
        <p>{t.nt_routingHelp}</p>
        <table aria-labelledby="nt-routing">
          <thead>
            <tr>
              <th scope="col">{t.nt_event}</th>
              <th scope="col">{t.nt_goesTo}</th>
              {NOTIFY_CHANNELS.map((c) => (
                <th scope="col" key={c}>
                  {t[`nt_ch_${c}`]}
                </th>
              ))}
              <th scope="col">{t.nt_on}</th>
            </tr>
          </thead>
          <tbody>
            {routesDraft.map((r, i) => {
              const name = t[`nt_ev_${r.event}`];
              return (
                <tr key={r.event}>
                  <th scope="row">{name}</th>
                  <td>{t[`nt_aud_${eventByKey(r.event)?.audience}`]}</td>
                  {NOTIFY_CHANNELS.map((c) => (
                    <td key={c}>
                      <input
                        type="checkbox"
                        checked={r.channels.includes(c)}
                        aria-label={`${name}: ${t[`nt_ch_${c}`]}`}
                        onChange={() => setRoutesDraft((all) => all.map((x, j) => (j === i ? toggleChannel(x, c) : x)))}
                      />
                    </td>
                  ))}
                  <td>
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      disabled={!canSwitchOn(r)}
                      aria-label={`${name}: ${t.nt_on}`}
                      onChange={(e) => setRoutesDraft((all) => all.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {notice('routing')}
        <p>
          <button
            type="button"
            onClick={saveRouting}
            disabled={!routesChanged || busy !== ''}
            aria-disabled={!routesChanged || busy !== ''}
          >
            {busy === 'routing' ? t.nt_saving : t.nt_saveRouting}
          </button>
        </p>
      </section>

      <section aria-labelledby="nt-providers">
        <h2 id="nt-providers">{t.nt_providers}</h2>
        <p>{t.nt_providersHelp}</p>
        {providers.map((p) => {
          const d = providerDraft[p.channel];
          const changed = d.enabled !== p.enabled || d.senderIdRef !== (p.senderIdRef ?? '');
          return (
            <fieldset key={p.channel}>
              <legend>{t[`nt_ch_${p.channel}`]}</legend>
              <label htmlFor={`nt-sender-${p.channel}`}>{t.nt_sender}</label>
              <input
                id={`nt-sender-${p.channel}`}
                value={d.senderIdRef}
                maxLength={100}
                autoComplete="off"
                onChange={(e) => setProviderDraft((x) => ({ ...x, [p.channel]: { ...d, senderIdRef: e.target.value } }))}
              />
              <label className="check">
                <input
                  type="checkbox"
                  checked={d.enabled}
                  onChange={(e) => setProviderDraft((x) => ({ ...x, [p.channel]: { ...d, enabled: e.target.checked } }))}
                />{' '}
                {t.nt_providerOn}
              </label>
              <button
                type="button"
                onClick={() => saveProvider(p.channel)}
                disabled={!changed || busy !== ''}
                aria-disabled={!changed || busy !== ''}
              >
                {busy === `provider-${p.channel}` ? t.nt_saving : t.nt_saveProvider}
              </button>
            </fieldset>
          );
        })}
        {notice('providers')}
        <p className="hint">{t.nt_credentialsNote}</p>
      </section>
      {stepUp}
    </div>
  );
}
