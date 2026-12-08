// Request-body validation generated from the OpenAPI contract itself, so the code cannot drift from the contract.
// Validates only; it never changes the body. Error output names the field and the rule, never the submitted value.
import fs from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

export const CONTRACT_PATH = new URL('../../../../03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json', import.meta.url);

export function loadContract(path = CONTRACT_PATH) {
  return JSON.parse(fs.readFileSync(path, 'utf8'));
}

export function createBodyValidators(doc = loadContract()) {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: true });
  addFormats(ajv);
  ajv.addSchema(doc, 'kpf');
  const out = new Map();
  for (const item of Object.values(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (!op?.operationId) continue;
      const json = op.requestBody?.content?.['application/json']?.schema;
      out.set(op.operationId, {
        method: method.toUpperCase(),
        hasBody: Boolean(op.requestBody),
        bodyRequired: op.requestBody?.required === true,
        // The media types the contract allows for the body. JSON for almost every operation; a file upload lists the file types.
        mediaTypes: Object.keys(op.requestBody?.content ?? {}),
        validate: json ? ajv.compile(json.$ref ? { $ref: `kpf${json.$ref}` } : json) : null,
      });
    }
  }
  return out;
}

export function describeErrors(errors) {
  return (errors ?? []).slice(0, 20).map((e) => ({
    field: e.instancePath || (e.params?.missingProperty ? `/${e.params.missingProperty}` : '/'),
    rule: e.keyword,
    message: e.keyword === 'additionalProperties' ? `unknown field "${e.params.additionalProperty}"` : e.message,
  }));
}
