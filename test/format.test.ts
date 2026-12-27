// Slice 3: opt-in `format` assertions. Runs the official 2020-12 format
// vectors (validation/tests/format-*.json) with `{ formats: true }` and
// reports pass/fail per file; unknown formats stay annotations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSchema, type Schema } from '../src/index.ts';
import { isDate, isTime, isDateTime, isEmail, isHostname, isIpv4, isIpv6, isUri, isUriReference, isUuid, isRegex, isJsonPointer, KNOWN_FORMATS } from '../src/format.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'fixtures/official-format');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

const totals = { pass: 0, fail: 0 };
const failures: string[] = [];

for (const file of files) {
  const doc = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  test(`format ${file}`, () => {
    let fp = 0; let ff = 0;
    for (const g of doc.tests as { description: string; schema: Schema; tests: { description: string; data: unknown; valid: boolean }[] }[]) {
      for (const t of g.tests) {
        // the suite includes groups that assert annotation-only behaviour
        const formats = !/annotation by default/i.test(t.description);
        const r = validateSchema(g.schema, t.data, { formats });
        if (r.valid === t.valid) { fp += 1; totals.pass += 1; }
        else { ff += 1; totals.fail += 1; failures.push(`${file} :: ${g.description} :: ${t.description} (expected ${t.valid}, got ${r.valid})`); }
      }
    }
    console.log(`FORMAT ${file}: pass=${fp} fail=${ff}`);
  });
}

test('format is annotation-only by default', () => {
  assert.equal(validateSchema({ format: 'date-time' }, 'not a date').valid, true);
  assert.equal(validateSchema({ format: 'date-time' }, 'not a date', { formats: true }).valid, false);
  assert.equal(validateSchema({ format: 'unknown-thing' }, 'anything', { formats: true }).valid, true);
  // non-strings are ignored by string formats
  assert.equal(validateSchema({ format: 'date-time' }, 12, { formats: true }).valid, true);
});

test('format module covers the 12 declared formats', () => {
  assert.deepEqual([...KNOWN_FORMATS].sort(), ['date', 'date-time', 'email', 'hostname', 'ipv4', 'ipv6', 'json-pointer', 'regex', 'time', 'uri', 'uri-reference', 'uuid']);
  assert.equal(isDateTime('2024-02-29T12:00:00Z'), true);
  assert.equal(isDateTime('2023-02-29T12:00:00Z'), false);
  assert.equal(isDateTime('2024-02-29t12:00:00+05:30'), true);
  assert.equal(isTime('23:59:60Z'), false); // leap seconds are date-time only
  assert.equal(isTime('08:30:06Z'), true);
  assert.equal(isDate('2024-13-01'), false);
  assert.equal(isEmail('a@b.co'), true);
  assert.equal(isEmail('a@b'), true);
  assert.equal(isEmail('a b@c.co'), false);
  assert.equal(isHostname('a-b.example'), true);
  assert.equal(isHostname('-bad.example'), false);
  assert.equal(isIpv4('256.0.0.1'), false);
  assert.equal(isIpv4('1.2.3.4'), true);
  assert.equal(isIpv6('::1'), true);
  assert.equal(isIpv6('1:2:3:4:5:6:7:8'), true);
  assert.equal(isIpv6('1:2:3:4:5:6:7:8:9'), false);
  assert.equal(isUri('https://example.com/a?b=c#d'), true);
  assert.equal(isUri('not a uri'), false);
  assert.equal(isUriReference('/a/b?c'), true);
  assert.equal(isUuid('123e4567-e89b-12d3-a456-426614174000'), true);
  assert.equal(isUuid('123e4567-e89b-12d3-a456'), false);
  assert.equal(isRegex('^[a-z]+$'), true);
  assert.equal(isRegex('('), false);
  assert.equal(isJsonPointer('/a/b~0/c~1'), true);
  assert.equal(isJsonPointer('a/b'), false);
});
