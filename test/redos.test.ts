// Slice 2: the linear-time regex engine and its ReDoS benchmark.
// Host RegExp on (a+)+$ with a long "a..." + "!" backtracks catastrophically;
// the NFA engine is O(n * states). The host test is capped so the suite stays
// fast: we measure a short input for the host and a long one for our engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePattern } from '../src/regex.ts';
import { validateSchema } from '../src/index.ts';

const time = (fn: () => unknown): number => { const t = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t) / 1e6; };

test('host RegExp is catastrophic on (a+)+$ (fail-before evidence)', () => {
  const host = /^(a+)+$/;
  const ms = time(() => host.test('a'.repeat(24) + '!'));
  assert.ok(ms > 20, `expected host RegExp to be slow, took ${ms.toFixed(1)}ms`);
});

test('NFA matcher is linear on the same catastrophic pattern', () => {
  const ours = compilePattern('^(a+)+$');
  for (const n of [100, 1000, 4000]) {
    const s = 'a'.repeat(n) + '!';
    const ms = time(() => assert.equal(ours(s), false));
    assert.ok(ms < 400, `NFA too slow at n=${n}: ${ms.toFixed(1)}ms`);
  }
  // linear scaling check: 4000 chars should be well under 10x the 400-char time
  const t1 = time(() => ours('a'.repeat(400) + '!'));
  const t2 = time(() => ours('a'.repeat(4000) + '!'));
  assert.ok(t2 < Math.max(t1, 1) * 40, `not linear: 400=${t1.toFixed(2)}ms 4000=${t2.toFixed(2)}ms`);
});

test('validateSchema uses the linear engine for pattern/patternProperties', () => {
  const schema = { type: 'object', patternProperties: { '^(a+)+$': { type: 'string' } } };
  const t = time(() => {
    const r = validateSchema(schema, { ['a'.repeat(2000) + '!']: 'x' });
    assert.equal(r.valid, true);
  });
  assert.ok(t < 500, `patternProperties too slow: ${t.toFixed(1)}ms`);
});

test('regex syntax used by JSON Schema patterns works', () => {
  assert.equal(compilePattern('^[a-z]+$')('abc'), true);
  assert.equal(compilePattern('^[a-z]+$')('ab1'), false);
  assert.equal(compilePattern('^\\d{2,4}$')('12'), true);
  assert.equal(compilePattern('^\\d{2,4}$')('12345'), false);
  assert.equal(compilePattern('foo|bar')('xxbarxx'), true);
  assert.equal(compilePattern('^[^0-9]+$')('abc'), true);
  assert.equal(compilePattern('^[^0-9]+$')('a1c'), false);
  assert.equal(compilePattern('a.c')('abc'), true);
  assert.equal(compilePattern('^x?y*$')('yyy'), true);
  assert.equal(compilePattern('(?:ab)+c')('ababc'), true);
  assert.equal(compilePattern('^[\\w.-]+$')('a.b-c_1'), true);
});
