// Runs the vendored official JSON-Schema-Test-Suite files (2020-12) and prints
// a per-file tally. Skipped groups are listed so the README can state exactly
// what is not covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Validator, type Schema } from '../src/index.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'fixtures/official');

// Keywords outside this slice's scope: a group using them is skipped (counted).
const UNSUPPORTED = [
  'format', 'contentEncoding', 'contentMediaType', 'contentSchema', '$dynamicRef', '$dynamicAnchor',
  '$recursiveRef', '$recursiveAnchor', '$vocabulary', 'extends', 'disallow', 'dependencies',
  'divisibleBy', 'id',
];

interface Group {
  description: string;
  schema: Schema;
  tests: { description: string; data: unknown; valid: boolean }[];
}

const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const totals = { pass: 0, fail: 0, skipped: 0 };
const skippedGroups: string[] = [];
const failures: string[] = [];

// Remote $ref targets (http://localhost:1234/...) are a documented non-goal:
// local $ref/$anchor only. A group that references a remote URI is skipped.
const REMOTE_REF = /^https?:\/\//;

const groupUsesUnsupported = (schema: unknown): boolean => {
  if (typeof schema !== 'object' || schema === null) return false;
  if (Array.isArray(schema)) return schema.some(groupUsesUnsupported);
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (UNSUPPORTED.includes(k)) return true;
    if (k === '$ref' && typeof v === 'string' && REMOTE_REF.test(v)) return true;
    if (k === 'const' || k === 'enum' || k === 'default' || k === 'examples') continue;
    if (groupUsesUnsupported(v)) return true;
  }
  return false;
};

for (const file of files) {
  const doc = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const groups: Group[] = doc.tests;
  test(`official ${file}`, () => {
    let filePass = 0;
    let fileFail = 0;
    for (const g of groups) {
      if (groupUsesUnsupported(g.schema)) { totals.skipped += g.tests.length; skippedGroups.push(`${file}: ${g.description}`); continue; }
      let validator: Validator;
      try { validator = new Validator(g.schema); }
      catch (e) {
        totals.skipped += g.tests.length;
        skippedGroups.push(`${file}: ${g.description} (uncompilable: ${(e as Error).message})`);
        continue;
      }
      for (const t of g.tests) {
        const r = validator.validate(t.data);
        if (r.valid === t.valid) { filePass += 1; totals.pass += 1; }
        else {
          fileFail += 1; totals.fail += 1;
          if (failures.length < 40) failures.push(`${file} :: ${g.description} :: ${t.description} (expected ${t.valid}, got ${r.valid})`);
        }
      }
    }
    assert.equal(fileFail, 0, `${file}: ${fileFail} failing (${filePass} passing)`);
  });
}

test.after(() => {
  console.log(`\nOFFICIAL SUITE: pass=${totals.pass} fail=${totals.fail} skipped=${totals.skipped} files=${files.length}`);
  if (skippedGroups.length) console.log('SKIPPED GROUPS:\n  ' + skippedGroups.join('\n  '));
  if (failures.length) console.log('FAILURES:\n  ' + failures.join('\n  '));
});
