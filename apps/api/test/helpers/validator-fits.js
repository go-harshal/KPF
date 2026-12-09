import { ObjectId } from 'mongodb';

// A tiny checker for the subset of $jsonSchema the collection validators use, so what the builder makes can be compared with the
// database's own rules without a database. Contract-valid data that the validator would refuse is a 500 at the worst moment.
export function fits(schema, value, path = '$') {
  const problems = [];
  const types = [].concat(schema.bsonType ?? []);
  if (types.length) {
    const kind = (v) =>
      v === null
        ? 'null'
        : v instanceof ObjectId
          ? 'objectId'
          : v instanceof Date
            ? 'date'
            : Array.isArray(v)
              ? 'array'
              : Number.isInteger(v)
                ? 'int'
                : typeof v === 'boolean'
                  ? 'bool'
                  : typeof v === 'object'
                    ? 'object'
                    : typeof v;
    if (!types.includes(kind(value))) return [`${path}: expected ${types.join('|')}, got ${kind(value)}`];
  }
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${path}: ${JSON.stringify(value)} not in enum`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) problems.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) problems.push(`${path}: does not match ${schema.pattern}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) problems.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) problems.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(value.map(String)).size !== value.length) problems.push(`${path}: repeated items`);
    if (schema.items) value.forEach((v, i) => problems.push(...fits(schema.items, v, `${path}[${i}]`)));
  }
  if (typeof schema.minimum === 'number' && typeof value === 'number' && value < schema.minimum)
    problems.push(`${path}: below ${schema.minimum}`);
  if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof ObjectId) && !(value instanceof Date)) {
    for (const key of schema.required ?? []) if (!(key in value)) problems.push(`${path}.${key}: required but missing`);
    for (const [key, sub] of Object.entries(schema.properties ?? {}))
      if (key in value) problems.push(...fits(sub, value[key], `${path}.${key}`));
  }
  return problems;
}
