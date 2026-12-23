// Reads and checks the release settings. Pure functions, so they can be tested without an Android tool chain.
const REQUIRED = [
  'KPF_API_BASE_URL',
  'KPF_APP_VERSION',
  'KPF_VERSION_CODE',
  'KPF_UPLOAD_STORE_FILE',
  'KPF_UPLOAD_STORE_PASSWORD',
  'KPF_UPLOAD_KEY_ALIAS',
  'KPF_UPLOAD_KEY_PASSWORD',
];

function parseEnvFile(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

/** The problems with the settings, as sentences. An empty list means a release can be built. No value is ever repeated back. */
function problems(env, fileExists) {
  const out = REQUIRED.filter(k => !env[k]).map(k => `${k} is empty.`);
  const url = env.KPF_API_BASE_URL;
  if (url && !/^https:\/\/[^/\s]+\/api\/v1$/.test(url)) out.push('KPF_API_BASE_URL must look like https://kunalpoultryfarms.in/api/v1');
  if (env.KPF_APP_VERSION && !/^\d+\.\d+\.\d+$/.test(env.KPF_APP_VERSION)) out.push('KPF_APP_VERSION must look like 1.0.0');
  if (env.KPF_VERSION_CODE && !/^[1-9]\d{0,8}$/.test(env.KPF_VERSION_CODE)) out.push('KPF_VERSION_CODE must be a whole number from 1');
  if (env.KPF_UPLOAD_STORE_FILE && !fileExists(env.KPF_UPLOAD_STORE_FILE)) out.push('KPF_UPLOAD_STORE_FILE does not point to a file.');
  return out;
}

module.exports = { REQUIRED, parseEnvFile, problems };
