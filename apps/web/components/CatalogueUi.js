// Small shared pieces of the catalogue screens: the page menu, a labelled box with its problems, and the words for a refusal.
import Link from 'next/link';
import { formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

const LINKS = [
  ['products', '/portal/products', 'cat_nav_products'],
  ['categories', '/portal/categories', 'cat_nav_categories'],
  ['units', '/portal/units', 'cat_nav_units'],
];

/** The three catalogue pages share one small menu. The current page is marked with aria-current, not by colour alone. */
export function CatalogueNav({ lang, current }) {
  const t = messages[lang];
  return (
    <nav aria-label={t.cat_nav_label} className="subnav">
      <ul>
        {LINKS.map(([id, href, key]) => (
          <li key={id}>
            <Link href={href} aria-current={id === current ? 'page' : undefined}>
              {t[key]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The short marks a list row carries: changes are waiting, a time is set, or a timed publication did not happen (D-0275). */
export function WaitingMarks({ lang, record }) {
  const t = messages[lang];
  return (
    <>
      {record.pendingChanges && <span className="sub-line">{t.cv_listWaiting}</span>}
      {record.scheduledPublishAt && (
        <span className="sub-line">{t.cv_listTime.replace('{when}', formatWhen(record.scheduledPublishAt, lang))}</span>
      )}
      {record.scheduleProblems && <span className="overdue">{t.cv_listFailed}</span>}
    </>
  );
}

/** What is wrong with a box, in words. A reason this screen has no words for is shown with its code, never hidden. */
export const reasonText = (t, reason) => t[`cf_r_${reason}`] ?? t.cf_r_UNKNOWN.replace('{code}', String(reason));
export const conflictText = (t, code) => t[`cf_c_${code}`] ?? t.cf_c_UNKNOWN.replace('{code}', String(code));

/** One sentence for a failed save, from the answer the API gave. */
export function failureText(t, res) {
  if (res.status === 0) return t.cf_network;
  if (res.status === 403) return t.cf_denied;
  if (res.status === 412 || res.status === 428) return t.cf_stale;
  if (res.status === 409) return conflictText(t, res.code);
  if (res.status === 422) return t.cf_invalid;
  return t.cf_failed;
}

/** A labelled box. `children` is called with the attributes the control needs so the label, hint and problems are tied to it. */
export function Field({ id, label, hint, problems = [], t, children }) {
  const has = problems.length > 0;
  const described = [hint ? `${id}-hint` : null, has ? `${id}-err` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
      {children({ id, 'aria-describedby': described, 'aria-invalid': has ? 'true' : undefined })}
      <div id={`${id}-err`}>
        {problems.map((p) => (
          <p key={p.reason} role="alert" className="form-error">
            {reasonText(t, p.reason)}
          </p>
        ))}
      </div>
    </div>
  );
}

/** The problems that belong to one box. */
export const forField = (problems, field) => problems.filter((p) => p.field === field);

/** Problems with no box of their own (a link or the form as a whole). */
export function FormProblems({ t, problems, boxes }) {
  const loose = problems.filter((p) => !boxes.includes(p.field));
  if (loose.length === 0) return null;
  return (
    <div role="alert">
      {loose.map((p) => (
        <p key={`${p.field}-${p.reason}`} className="form-error">
          {reasonText(t, p.reason)}
        </p>
      ))}
    </div>
  );
}
