'use client';
// Lets a screen run a sensitive action and, when the API asks for a fresh authenticator code, show the prompt and run it once more.
//   const { guard, panel } = useStepUp(lang);
//   guard(() => apiSend(...), (res) => { ...handle the final answer... });
//   ...render {panel} where the prompt should appear.
// `done` is called exactly once with the final answer; if the person cancels the prompt it gets { ok:false, status:403, code:'STEP_UP_CANCELLED' }.
import { useState } from 'react';
import { needsStepUp } from '../lib/stepup-rules.js';
import StepUpPanel from './StepUpPanel.js';

export default function useStepUp(lang) {
  const [pending, setPending] = useState(null);

  async function guard(action, done) {
    const res = await action();
    if (needsStepUp(res)) setPending({ action, done });
    else done(res);
  }

  const panel = pending ? (
    <StepUpPanel
      lang={lang}
      onDone={() => {
        const p = pending;
        setPending(null);
        guard(p.action, p.done);
      }}
      onCancel={() => {
        const p = pending;
        setPending(null);
        p.done({ ok: false, status: 403, data: null, code: 'STEP_UP_CANCELLED' });
      }}
    />
  ) : null;

  return { guard, panel };
}
