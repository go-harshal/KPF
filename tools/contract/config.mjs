import path from 'node:path';
const dir = process.env.KPF_CONTRACT_DIR || '03_api_contract';
const base = process.env.KPF_CONTRACT_BASENAME || 'KPF_OpenAPI_3.1.1_Complete_Contract_v1.0';
export const YAML_PATH = path.resolve(dir, `${base}.yaml`);
export const JSON_PATH = path.resolve(dir, `${base}.json`);
export const INDEX_PATH = path.resolve(dir, process.env.KPF_INDEX_FILE || 'KPF_API_Endpoint_Reference_v1.0.csv');
