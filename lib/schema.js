// The part of JSON Schema the two schemas in schema/ use, so the files an
// editor checks against are the ones the hub enforces.
const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v);

export function validate(schema, value, root = schema, path = '') {
  const at = path || 'the manifest';
  if (schema.$ref) return validate(schema.$ref.slice(2).split('/').reduce((o, k) => o[k], root), value, root, path);
  if (schema.anyOf) {
    const all = schema.anyOf.map((s) => validate(s, value, root, path));
    return all.some((e) => !e.length) ? [] : [`${at}: not one of the allowed forms (${all.map((e) => e[0]).join('; ')})`];
  }
  if ('const' in schema && value !== schema.const) return [`${at}: must be ${JSON.stringify(schema.const)}`];
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: must be one of ${schema.enum.join(', ')}`];
  const t = typeOf(value);
  if (schema.type && t !== schema.type && !(schema.type === 'number' && t === 'integer')) return [`${at}: must be ${schema.type}, is ${t}`];
  const errors = [];
  if (t === 'string') {
    if (schema.minLength && value.trim().length < schema.minLength) errors.push(`${at}: is empty`);
    if (schema.maxLength && value.length > schema.maxLength) errors.push(`${at}: ${value.length} characters, the limit is ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: ${JSON.stringify(value)} does not have the right form (${schema.pattern})`);
  } else if (t === 'array') {
    if (schema.minItems && value.length < schema.minItems) errors.push(`${at}: needs at least ${schema.minItems}`);
    if (schema.maxItems && value.length > schema.maxItems) errors.push(`${at}: ${value.length} items, the limit is ${schema.maxItems}`);
    if (schema.items) value.forEach((v, i) => errors.push(...validate(schema.items, v, root, `${path}[${i}]`)));
  } else if (t === 'object') {
    for (const k of schema.required ?? []) if (!Object.hasOwn(value, k)) errors.push(`${path ? `${path}.` : ''}${k}: is missing`);
    for (const [k, v] of Object.entries(value)) {
      const p = path ? `${path}.${k}` : k;
      if (schema.properties && Object.hasOwn(schema.properties, k)) errors.push(...validate(schema.properties[k], v, root, p));
      else if (schema.additionalProperties === false) errors.push(`${p}: unknown field`);
    }
  }
  return errors;
}
