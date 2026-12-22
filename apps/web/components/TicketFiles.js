'use client';
// Files on a support ticket: the links to open them, and the box that uploads new ones before the ticket or reply is sent.
import { useState } from 'react';
import { checkTicketFile, MAX_TICKET_FILES, TICKET_FILE_ACCEPT, ticketFileUrl } from '../lib/ticket-files.js';
import { uploadPicture, uploadProblemKey } from '../lib/upload.js';
import { fill } from '../lib/format.js';
import { messages } from '../lib/i18n.js';

export function TicketFileLinks({ lang, ids }) {
  const t = messages[lang];
  if (!ids?.length) return null;
  return (
    <ul className="files">
      {ids.map((id, i) => (
        <li key={id}>
          <a href={ticketFileUrl(id)} target="_blank" rel="noopener">
            {fill(t.tkf_file, { n: i + 1 })}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** `files` is [{ id, name }]; `onChange` receives the new list. `onBusy` says when an upload is running. */
export default function TicketFilePicker({ lang, files, onChange, onBusy }) {
  const t = messages[lang];
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function choose(e) {
    const input = e.target;
    const chosen = Array.from(input.files ?? []);
    input.value = '';
    if (chosen.length === 0) return;
    if (files.length + chosen.length > MAX_TICKET_FILES) return setProblem(t.tkf_tooMany);
    setProblem('');
    setBusy(true);
    onBusy?.(true);
    let list = files;
    for (const file of chosen) {
      const out = await uploadPicture(file, 'TICKET_ATTACHMENT', { check: checkTicketFile });
      if (!out.ok) {
        setProblem(`${file.name}: ${t[uploadProblemKey(out)]}`);
        break;
      }
      list = [...list, { id: out.assetId, name: file.name }];
      onChange(list);
    }
    setBusy(false);
    onBusy?.(false);
  }

  return (
    <div>
      <label>
        {t.tkf_add}
        <input type="file" accept={TICKET_FILE_ACCEPT} multiple onChange={choose} disabled={busy} />
      </label>
      <p className="table-note">{t.tkf_help}</p>
      {files.length > 0 && (
        <ul className="files">
          {files.map((f) => (
            <li key={f.id}>
              {f.name}{' '}
              <button type="button" className="button--secondary" onClick={() => onChange(files.filter((x) => x.id !== f.id))}>
                {t.tkf_remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="table-note">
        {busy ? t.tkf_sending : ''}
      </p>
      {problem && (
        <p role="alert" className="form-error">
          {problem}
        </p>
      )}
    </div>
  );
}
