<div align="center">

<img src="assets/banner.svg" alt="jsonschema-ts: a zero-dependency JSON Schema 2020-12 validator with deterministic error paths" width="100%" />

### 🔎 JSON Schema 2020-12, validated in one small TypeScript file

A zero-dependency validator for **Draft 2020-12**: compile a schema, validate an instance, get sorted `instancePath` + `keyword` errors. Includes the annotation engine for `unevaluatedProperties` / `unevaluatedItems` and a `validate` CLI with exit codes 0 / 1 / 2.

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.6-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Runtime deps](https://img.shields.io/badge/runtime_dependencies-0-3B82F6?style=for-the-badge)](#-how-it-works)
[![Tests](https://img.shields.io/badge/tests-63_passing-22D3A6?style=for-the-badge)](#-tests)
[![Official suite](https://img.shields.io/badge/2020--12_suite-1214_passing-18A999?style=for-the-badge)](#-tests)
[![License](https://img.shields.io/badge/license-MIT-22C55E?style=for-the-badge)](LICENSE)
[![Status](https://img.shields.io/badge/status-slice_3-FFCB6B?style=for-the-badge)](#-scope-and-limits)

</div>

---

## ✨ Why this exists

Node has no built-in JSON Schema validator, and the two common JavaScript validators are either large (codegen-based) or reported unmaintained. This project takes the smallest useful slice: a **single-file, zero-dependency 2020-12 engine** with deterministic errors for CI and a published conformance number against the official test suite.

See [the validation gate](../../team/research/validation-gate-jsonschema.md) for the dated demand evidence.

## 🚀 Run it

Requires **Node.js 22.6+** (TypeScript is executed through Node's built-in type stripping — no build step).

```sh
npm test                                        # 63 tests (unit + official suite + formats)
node bin/validate.ts schema.json instance.json # exit 0 valid, 1 invalid, 2 usage
node bin/validate.ts schema.json instance.json --json
node bin/validate.ts test/fixtures/demo-schema.json test/fixtures/demo-instance.json
```

```js
import { validateSchema } from './src/index.ts';

const r = validateSchema(
  { type: 'object', required: ['name'], properties: { name: { type: 'string' } }, unevaluatedProperties: false },
  { name: 'Ada', extra: true },
);
// r.valid === false
// r.errors -> [{ instancePath: '/extra', keyword: 'unevaluatedProperties', params: { property: 'extra' } }]
```

## 🧰 How it works

<img src="assets/flow.svg" alt="Pipeline: schema JSON is compiled into a node graph with a ref registry, validated against the instance, and produces sorted errors with instancePath and keyword" width="100%" />

- **Compile:** walk the schema once, register `$id` / `$anchor` targets, resolve `$ref` (JSON Pointer, percent-decoded fragments, local registry).
- **Evaluate:** keywords, applicators (`allOf`/`anyOf`/`oneOf`/`not`/`if`), and annotation collection (`properties`, `patternProperties`, `additionalProperties`, `prefixItems`, `items`, `contains`) — then `unevaluatedProperties` / `unevaluatedItems` run last over the merged annotations.
- **Linear-time regex:** `pattern` / `patternProperties` run on a small Thompson-NFA engine (`src/regex.ts`) — no backtracking, so `(a+)+$` against `a…a!` is linear instead of catastrophic. No backreferences, lookaround or `\p{...}` beyond `L N M P S Z C`.

### Supported keywords (2020-12)

`type`, `enum`, `const`, `required`, `properties`, `patternProperties`, `additionalProperties`, `propertyNames`, `minProperties`, `maxProperties`, `dependentSchemas`, `dependentRequired`, `prefixItems`, `items`, `contains`, `minContains`, `maxContains`, `minItems`, `maxItems`, `uniqueItems`, `allOf`, `anyOf`, `oneOf`, `not`, `if`/`then`/`else`, `unevaluatedProperties`, `unevaluatedItems`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf` (exact decimal arithmetic), `minLength`, `maxLength`, `pattern`, `$ref`, `$defs`, `$id`, `$anchor`, boolean schemas.

Legacy compatibility extras (not 2020-12, kept because the suite exercises them): `type: "any"`, schema entries inside `type` arrays, `items` as an array + `additionalItems`, boolean `exclusiveMinimum`/`exclusiveMaximum`, `required: true` on a property schema.

### Opt-in `format` assertions

`format` is an annotation by default (2020-12). Pass `{ formats: true }` to assert:

```ts
import { validateSchema } from 'jsonschema-ts-2020';
validateSchema({ format: 'date-time' }, 'not a date').valid;                    // true (annotation)
validateSchema({ format: 'date-time' }, 'not a date', { formats: true }).valid; // false
```

Implemented (zero dependencies, `src/format.ts`): `date-time`, `date`, `time`, `email`,
`hostname` (incl. punycode + IDNA context checks), `ipv4`, `ipv6`, `uri`, `uri-reference`,
`uuid`, `regex`, `json-pointer`. Unknown formats stay annotations.

Official 2020-12 format vectors (`test/fixtures/official-format/`, 615 tests):
**613 pass / 2 fail** — the two failures are the official `time` group that requires an
offset (`12:00:00` invalid), which contradicts the `hh:mm:ss` group that treats the offset
as optional (`08:30:06` valid); this implementation follows the optional-offset group.

### Benchmark: host `RegExp` vs the NFA

Run `node bench/pattern.mjs` (results below are from an actual run; the host path is
catastrophic on the first two families and the NFA stays linear):

| family | n | host RegExp ms | NFA ms | host | NFA |
|---|---:|---:|---:|---|---|
| `(a+)+b` | 10 | 0.14 | 0.18 | false | false |
| `(a+)+b` | 14 | 0.10 | 0.04 | false | false |
| `(a+)+b` | 18 | 0.95 | 0.12 | false | false |
| `(a+)+b` | 22 | 15.25 | 0.05 | false | false |
| `(a|a)*b` | 10 | 0.06 | 0.02 | false | false |
| `(a|a)*b` | 14 | 0.09 | 0.71 | false | false |
| `(a|a)*b` | 18 | 1.26 | 0.03 | false | false |
| `(a|a)*b` | 22 | 14.21 | 0.12 | false | false |
| `.*x` | 10 | 0.03 | 0.03 | false | false |
| `.*x` | 14 | 0.04 | 0.01 | false | false |
| `.*x` | 18 | 0.002 | 0.01 | false | false |
| `.*x` | 22 | 0.001 | 0.03 | false | false |

NFA scaling on the same inputs (host `RegExp` does not finish these):

| family | n=100 | n=1000 | n=4000 |
|---|---:|---:|---:|
| `(a+)+b` | 0.44 ms | 1.05 ms | 2.65 ms |
| `(a|a)*b` | 0.04 ms | 0.41 ms | 1.79 ms |
| `.*x` | 0.02 ms | 0.42 ms | 0.85 ms |

Honest read: the host `RegExp` is *faster* on the trivial `.*x` family at small n
(it has a fast path for `.*`); the NFA's advantage is that it never blows up.
One `(a|a)*b` sample at n=14 (0.71 ms) is jitter, not a regression — the same
pattern is 0.03 ms at n=18. Ratios are therefore only meaningful at n≥22 for the
first two families; at n=10–14 the two are within noise.

## 🧪 Tests

- `test/basic.test.ts` — 14 hand-written tests: type/subtype rules, sorted error paths, `$ref`/`$anchor`, `unevaluated*` through `allOf`/`$ref`, `prefixItems` + `unevaluatedItems`, `contains`/`minContains`/`maxContains`, `patternProperties`/`additionalProperties`, `dependentSchemas`, `if/then/else`, `not`/`oneOf`/`anyOf`, boolean schemas, exact `multipleOf`, cyclic `$ref` termination, `SchemaError`, `$id` registry.
- `test/format.test.ts` — runs the official 2020-12 format vectors with `{ formats: true }` (613/615; the 2 failures are the conflicting `time` offset group) plus module-level assertions.
- `bench/pattern.mjs` — the before/after benchmark table above (`bench/pattern-output.md` is the captured run).
- `test/redos.test.ts` — the ReDoS benchmark: host `RegExp` on `(a+)+$` against 24 `a`s + `!` is >20 ms (catastrophic), the NFA engine stays linear at 400 / 4000 chars, `validateSchema` with `patternProperties` on 2000 chars is under 500 ms, plus syntax coverage.
- `test/suite.test.ts` — the vendored official **JSON Schema Test Suite (Draft 2020-12)** subset (31 files under `test/fixtures/official/`): **1214 passing, 0 failing, 113 skipped**.

**Skipped (113 vectors, listed by the runner):**

| Why | Vectors |
|---|---|
| Remote `$ref` (`http://localhost:1234/...`) — no network / no remote registry | `ref.json`, `anchor.json` groups that use them |
| Legacy keywords: `dependencies`, `divisibleBy`, `extends`, `disallow`, `id` | `dependentRequired`, `dependentSchemas`, `multipleOf`, `additionalProperties` legacy groups |
| `$dynamicRef` / `$recursiveRef` groups | `unevaluatedItems`, `unevaluatedProperties` dynamic groups |

## 🗺️ Scope and limits (honest gaps)

- **No `format` assertions** (`email`, `uri`, `date-time`, …) — `format` is ignored (annotation only).
- **No `content*`** keywords (`contentEncoding`, `contentMediaType`, `contentSchema`).
- **No remote `$ref`** — only local `$ref` / `$anchor` / `$id` in the same document or the `schemas` registry.
- **No `$dynamicRef` / `$dynamicAnchor` / `$recursiveRef` / `$vocabulary`** and no custom vocabularies.
- **`format` is annotation-only unless `{ formats: true }`**; the asserted set is the 12 formats above (no `iri`, `idn-*`, `duration`, `uri-template`, `relative-json-pointer`, `json-pointer` is included).
- **Linear-time regex** is now the default for `pattern`/`patternProperties` (Thompson NFA, `src/regex.ts`); the ReDoS benchmark in `test/redos.test.ts` measures host `RegExp` vs the NFA on `(a+)+$`. Limits: no backreferences, no lookaround, no named groups, and `\p{...}` supports only `L N M P S Z C` (plus long names); `^`/`$` anchors only at string edges. Patterns outside the subset **fall back to the host `RegExp`** (`patternMatcher` returns `engine: 'regexp'`), which is correct but not linear-time — the benchmark covers the subset only.
- **No code generation**, no draft-04/06/07 modes, no OpenAPI-specific keywords, no annotation output beyond internal use.
- **`multipleOf`** uses exact decimal scaling (BigInt) — correct for decimals, no float epsilon.
- **Cycle guard** is a per-path depth cap (200) + schema-identity check; pathological schemas can still be slow.
- Tested on Node 22/24 in CI (Node 20 cannot strip TypeScript types natively); no npm publish yet (`package.json` is ready).

## 🗺️ Next slices

- Publish to npm and a browser playground page.
- `format` assertions (opt-in) and `content*`.
- Remote `$ref` with a fetch-free registry option.

## 📜 License

MIT — see [LICENSE](LICENSE).
