'use client';
// Saves a business setting. Every such save needs an authenticator check from the last few minutes (the settings operation is a
// critical one), so when the API asks for a fresh code the prompt is shown and the save is sent again.
//   const { save, panel } = useSettingSave(lang);
//   const res = await save('/admin/settings/KEY', { value }, etag);   // res.code is STEP_UP_CANCELLED if the person backs out
//   ...render {panel}.
import { apiSend } from '../lib/api-client.js';
import useStepUp from './use-step-up.js';

export default function useSettingSave(lang) {
  const { guard, panel } = useStepUp(lang);
  const save = (path, body, etag) => new Promise((done) => guard(() => apiSend('PATCH', path, body, { ifMatch: etag }), done));
  return { save, panel };
}
