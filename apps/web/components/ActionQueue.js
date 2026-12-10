// Action queue (A02): what is waiting for a decision right now, from the API. Payments needing review and low stock are not here
// because the API cannot say yet (D-0146).
import { messages } from '../lib/i18n.js';
import { formatCount } from '../lib/format.js';

export default function ActionQueue({ queue, lang }) {
  const t = messages[lang];
  return (
    <section className="panel" aria-labelledby="queue-h">
      <h2 id="queue-h">{t.dash_queue}</h2>
      <ul className="queue">
        {(queue?.items ?? []).map((i) => (
          <li key={i.id}>
            <span>{t[`queue_${i.id}`] ?? i.id}</span>
            <strong>{formatCount(i.count, lang)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
