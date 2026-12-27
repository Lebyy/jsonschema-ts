import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Validator, validateSchema, SchemaError, type Schema } from '../src/index.ts';

const err = (schema: Schema, data: unknown) => validateSchema(schema, data).errors;

test('type: integer vs number vs boolean/null/array/object', () => {
  assert.equal(validateSchema({ type: 'integer' }, 1).valid, true);
  assert.equal(validateSchema({ type: 'integer' }, 1.5).valid, false);
  assert.equal(validateSchema({ type: 'number' }, 1).valid, true);
  assert.equal(validateSchema({ type: 'null' }, null).valid, true);
  assert.equal(validateSchema({ type: ['string', 'null'] }, null).valid, true);
  assert.equal(validateSchema({ type: 'object' }, []).valid, false);
});

test('errors carry instancePath + keyword deterministically (sorted)', () => {
  const schema: Schema = {
    type: 'object',
    required: ['a', 'b'],
    properties: { a: { type: 'integer' }, b: { type: 'string' } },
  };
  const r = validateSchema(schema, { a: 'x', b: 2, extra: true });
  assert.equal(r.valid, false);
  const paths = r.errors.map((e) => `${e.instancePath}:${e.keyword}`);
  assert.deepEqual(paths, ['/a:type', '/b:type']);
  assert.deepEqual(err(schema, {}).map((e) => e.keyword), ['required', 'required']);
});

test('$ref with $defs and $anchor', () => {
  const schema: Schema = {
    $defs: { positive: { type: 'integer', minimum: 1 } },
    properties: { n: { $ref: '#/$defs/positive' }, s: { $ref: '#str' } },
    $anchor: 'root',
    type: 'object',
  };
  assert.equal(validateSchema(schema, { n: 1 }).valid, true);
  assert.equal(validateSchema(schema, { n: 0 }).valid, false);
  assert.equal(validateSchema({ $defs: { t: { $anchor: 'str', type: 'string' } }, $ref: '#str' }, 'x').valid, true);
});

test('unevaluatedProperties sees properties from allOf/$ref', () => {
  const schema: Schema = {
    $defs: { base: { properties: { a: { type: 'string' } } } },
    allOf: [{ $ref: '#/$defs/base' }, { properties: { b: { type: 'number' } } }],
    unevaluatedProperties: false,
  };
  assert.equal(validateSchema(schema, { a: 'x', b: 1 }).valid, true);
  const r = validateSchema(schema, { a: 'x', b: 1, c: true });
  assert.equal(r.valid, false);
  assert.deepEqual(r.errors.map((e) => [e.instancePath, e.keyword, e.params.property]), [['/c', 'unevaluatedProperties', 'c']]);
});

test('prefixItems + items + unevaluatedItems', () => {
  const schema: Schema = { prefixItems: [{ type: 'string' }, { type: 'number' }], unevaluatedItems: false };
  assert.equal(validateSchema(schema, ['a', 1]).valid, true);
  const r = validateSchema(schema, ['a', 1, true]);
  assert.equal(r.valid, false);
  assert.equal(r.errors[0].keyword, 'unevaluatedItems');
  assert.equal(r.errors[0].instancePath, '/2');
});

test('contains/minContains/maxContains', () => {
  const schema: Schema = { contains: { const: 1 }, minContains: 2, maxContains: 3 };
  assert.equal(validateSchema(schema, [1, 1]).valid, true);
  assert.equal(validateSchema(schema, [1]).valid, false);
  assert.equal(validateSchema(schema, [1, 1, 1, 1]).valid, false);
  assert.equal(validateSchema({ contains: { type: 'string' } }, [1, 2]).errors[0].keyword, 'contains');
});

test('patternProperties + additionalProperties (false)', () => {
  const schema: Schema = { patternProperties: { '^x-': { type: 'string' } }, additionalProperties: false };
  assert.equal(validateSchema(schema, { 'x-a': 'ok' }).valid, true);
  assert.equal(validateSchema(schema, { 'x-a': 1 }).valid, false);
  const r = validateSchema(schema, { other: 1 });
  assert.equal(r.errors[0].keyword, 'additionalProperties');
});

test('dependentSchemas and if/then/else', () => {
  const schema: Schema = {
    dependentSchemas: { card: { required: ['billing'] } },
    if: { properties: { kind: { const: 'a' } } },
    then: { required: ['alpha'] },
    else: { required: ['beta'] },
  };
  assert.equal(validateSchema(schema, { card: true, billing: 1, kind: 'a', alpha: 1 }).valid, true);
  assert.equal(validateSchema(schema, { card: true }).valid, false);
  const r = validateSchema(schema, { kind: 'b' });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.keyword === 'required' && e.params.missing === 'beta'));
});

test('not/oneOf/anyOf', () => {
  assert.equal(validateSchema({ not: { type: 'string' } }, 'x').valid, false);
  assert.equal(validateSchema({ oneOf: [{ type: 'integer' }, { minimum: 0 }] }, 3).valid, false);
  assert.equal(validateSchema({ oneOf: [{ type: 'integer' }, { type: 'string' }] }, 3).valid, true);
  assert.equal(validateSchema({ anyOf: [{ type: 'string' }, { type: 'null' }] }, null).valid, true);
});

test('boolean schemas: true accepts, false rejects with error', () => {
  assert.equal(validateSchema(true, { anything: 1 }).valid, true);
  const r = validateSchema(false, 1);
  assert.equal(r.valid, false);
  assert.equal(r.errors[0].keyword, 'false');
});

test('multipleOf is exact on decimals', () => {
  assert.equal(validateSchema({ multipleOf: 0.25 }, 8.75).valid, true);
  assert.equal(validateSchema({ multipleOf: 0.25 }, 8.75000000000001).valid, false);
  assert.equal(validateSchema({ multipleOf: 1 }, 1e-20).valid, false);
});

test('cyclic $ref terminates and still validates', () => {
  const schema: Schema = { $defs: { node: { type: 'object', properties: { next: { $ref: '#/$defs/node' } } } }, $ref: '#/$defs/node' };
  assert.equal(validateSchema(schema, { next: { next: {} } }).valid, true);
  assert.equal(validateSchema(schema, { next: { next: 1 } }).valid, false);
});

test('SchemaError for a non-object schema', () => {
  assert.throws(() => new Validator('nope' as unknown as Schema), SchemaError);
});

test('Validator exposes registry for $id documents', () => {
  const v = new Validator({ $id: 'https://example.test/root.json', type: 'object', properties: { a: { $ref: 'https://example.test/other.json' } } }, {
    schemas: { 'https://example.test/other.json': { type: 'integer' } },
  });
  assert.equal(v.validate({ a: 1 }).valid, true);
  assert.equal(v.validate({ a: 'x' }).valid, false);
});
