import path from 'node:path';
const arg = process.argv.find((a) => a.startsWith('--v='));
const v = process.env.KPF_CONTRACT_VERSION || (arg ? arg.slice(4) : '1.0');
const dir = process.env.KPF_CONTRACT_DIR || '03_api_contract';
const base = process.env.KPF_CONTRACT_BASENAME || `KPF_OpenAPI_3.1.1_Complete_Contract_v${v}`;
export const CONTRACT_VERSION = v;
export const YAML_PATH = path.resolve(dir, `${base}.yaml`);
export const JSON_PATH = path.resolve(dir, `${base}.json`);
export const INDEX_PATH = path.resolve(dir, process.env.KPF_INDEX_FILE || `KPF_API_Endpoint_Reference_v${v}.csv`);
