// jsonschema-ts — a zero-dependency JSON Schema 2020-12 validator.
// Scope (README): core/validation keywords + annotation-based unevaluated*.
// No network, no code generation, no content assertions. `format` is an
// annotation by default (2020-12); pass `{ formats: true }` to assert it.

import { patternMatcher } from './regex.ts';
import { checkFormat } from './format.ts';

export type Schema = boolean | SchemaObject;
export interface SchemaObject { [keyword: string]: unknown }

export interface ValidationError {
  instancePath: string;
  keyword: string;
  params: Record<string, unknown>;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

interface Annot { props: Set<string>; items: Set<number> }

const emptyAnnot = (): Annot => ({ props: new Set(), items: new Set() });
const mergeAnnot = (into: Annot, from: Annot) => {
  for (const p of from.props) into.props.add(p);
  for (const i of from.items) into.items.add(i);
};

export class SchemaError extends Error {
  constructor(message: string) { super(message); this.name = 'SchemaError'; }
}

/* ------------------------------------------------------------ registry */

interface Target { schema: Schema; base: string }

function jsonPointer(root: unknown, pointer: string): unknown {
  if (pointer === '' || pointer === '#') return root;
  let frag = pointer.startsWith('#') ? pointer.slice(1) : pointer;
  // RFC 3986 fragment percent-decoding before JSON Pointer unescaping
  try { frag = decodeURIComponent(frag); } catch { /* keep raw */ }
  if (!frag.startsWith('/')) return undefined;
  let cur: any = root;
  for (const raw of frag.slice(1).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur === null || typeof cur !== 'object' || !(key in cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

function collectIds(schema: Schema, base: string, registry: Map<string, Target>) {
  if (typeof schema !== 'object' || schema === null) return;
  const id = typeof schema.$id === 'string' ? schema.$id : null;
  let nextBase = base;
  if (id !== null) {
    nextBase = id;
    registry.set(id, { schema, base: nextBase });
  }
  if (typeof schema.$anchor === 'string') {
    registry.set(`${nextBase}#${schema.$anchor}`, { schema, base: nextBase });
    registry.set(`#${schema.$anchor}`, { schema, base: nextBase });
  }
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'const' || k === 'enum' || k === 'default' || k === 'examples') continue;
    if (typeof v === 'object' && v !== null) {
      if (Array.isArray(v)) for (const item of v) collectIds(item as Schema, nextBase, registry);
      else collectIds(v as Schema, nextBase, registry);
    }
  }
}

/* ------------------------------------------------------------ helpers */

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const jsonEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!jsonEqual(a[i], b[i])) return false;
    return true;
  }
  if (isObject(a) && isObject(b)) {
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    for (const k of ak) if (!Object.prototype.hasOwnProperty.call(b, k) || !jsonEqual(a[k], b[k])) return false;
    return true;
  }
  return false;
};

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function typeMatches(expected: string, v: unknown): boolean {
  const t = typeOf(v);
  if (expected === 'number') return t === 'number' || t === 'integer';
  if (expected === 'integer') return t === 'integer';
  return t === expected;
}

/** Exact decimal "is a multiple of" using BigInt scaling. */
function isMultiple(value: number, factor: number): boolean {
  if (!Number.isFinite(value) || !Number.isFinite(factor) || factor === 0) return false;
  const toScaled = (n: number): { v: bigint; e: number } => {
    const s = n.toString();
    const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(s);
    if (!m) return { v: 0n, e: 0 };
    const sign = m[1] === '-' ? -1n : 1n;
    const int = m[2];
    const frac = m[3] || '';
    const exp = m[4] ? Number(m[4]) : 0;
    const digits = BigInt(int + frac) * sign;
    return { v: digits, e: exp - frac.length };
  };
  const a = toScaled(value);
  const b = toScaled(factor);
  if (b.v === 0n) return false;
  const e = Math.min(a.e, b.e);
  const av = a.v * 10n ** BigInt(a.e - e);
  const bv = b.v * 10n ** BigInt(b.e - e);
  return av % bv === 0n;
}

const escapePointer = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');
const childPath = (base: string, key: string | number) => `${base}/${escapePointer(String(key))}`;

/* --------------------------------------------------------------- engine */

export interface CompileOptions { schemas?: Record<string, Schema>; formats?: boolean }

export class Validator {
  readonly root: Schema;
  readonly registry = new Map<string, Target>();
  private readonly assertFormats: boolean;
  private schemaIds = new WeakMap<object, number>();
  private nextSchemaId = 1;

  private schemaId(schema: Schema): number {
    if (typeof schema === 'boolean') return schema ? 0 : -1;
    let id = this.schemaIds.get(schema as object);
    if (id === undefined) { id = this.nextSchemaId++; this.schemaIds.set(schema as object, id); }
    return id;
  }

  constructor(schema: Schema, options: CompileOptions = {}) {
    if (typeof schema !== 'boolean' && !isObject(schema)) throw new SchemaError('schema must be an object or boolean');
    this.root = schema;
    this.assertFormats = options.formats === true;
    collectIds(schema, '', this.registry);
    if (options.schemas) {
      for (const [uri, s] of Object.entries(options.schemas)) {
        collectIds(s, uri, this.registry);
        this.registry.set(uri, { schema: s, base: uri });
      }
    }
  }

  validate(instance: unknown): ValidationResult {
    const errors: ValidationError[] = [];
    const stack: string[] = [];
    const r = this.evalSchema(this.root, '', instance, '', errors, stack);
    return { valid: r.valid, errors: sortErrors(errors) };
  }

  private resolveRef(ref: string, base: string): Target | undefined {
    const direct = this.registry.get(ref);
    if (direct) return direct;
    // anchor: base#name
    if (this.registry.has(`${base}${ref}`)) return this.registry.get(`${base}${ref}`);
    // json pointer within base document
    const baseTarget = base ? this.registry.get(base) : undefined;
    const doc = baseTarget ? baseTarget.schema : this.root;
    if (ref.startsWith('#')) {
      const target = jsonPointer(doc, ref);
      if (target !== undefined) return { schema: target as Schema, base };
    }
    if (ref.includes('#')) {
      const [uri, frag] = ref.split('#');
      const t = this.registry.get(uri);
      if (t && frag.startsWith('/')) {
        const target = jsonPointer(t.schema, `#${frag}`);
        if (target !== undefined) return { schema: target as Schema, base: uri };
      }
    }
    return undefined;
  }

  private evalSchema(
    schema: Schema,
    instancePath: string,
    instance: unknown,
    base: string,
    errors: ValidationError[],
    stack: string[],
  ): { valid: boolean; annot: Annot } {
    if (typeof schema === 'boolean') {
      if (!schema) errors.push({ instancePath, keyword: 'false', params: {} });
      return { valid: schema, annot: emptyAnnot() };
    }
    const annot = emptyAnnot();
    const startErrors = errors.length;
    const add = (keyword: string, params: Record<string, unknown> = {}) =>
      errors.push({ instancePath, keyword, params });

    // cycle guard on the same (schema object, instance path): prevents infinite
    // recursion on recursive $ref, while allowing the same schema to be applied
    // at different instance locations.
    const guardKey = `${instancePath}\u0000${this.schemaId(schema)}`;
    if (stack.includes(guardKey)) return { valid: true, annot };
    if (stack.length > 200) return { valid: true, annot };

    const localBase = typeof schema.$id === 'string' ? schema.$id : base;
    const inner = (sub: Schema, path = instancePath, inst: unknown = instance, b = localBase, errs = errors) =>
      this.evalSchema(sub, path, inst, b, errs, stack);
    // evaluate sub and, if it is a boolean-false schema (which adds no error of
    // its own), record an error under the calling keyword.
    const check = (sub: Schema, keyword: string, path = instancePath, inst: unknown = instance, params: Record<string, unknown> = {}) => {
      const before = errors.length;
      const r = this.evalSchema(sub, path, inst, localBase, errors, stack);
      if (!r.valid && errors.length === before) {
        errors.push({ instancePath: path, keyword, params });
      } else if (!r.valid && errors.length === before + 1 && errors[before].keyword === 'false') {
        // a bare `false` subschema: report it under the keyword that applied it
        errors[before] = { instancePath: path, keyword, params };
      }
      return r;
    };

    // $ref first (sibling keywords still apply in 2020-12)
    if (typeof schema.$ref === 'string') {
      const target = this.resolveRef(schema.$ref, localBase);
      if (!target) { add('$ref', { ref: schema.$ref }); return { valid: false, annot }; }
      stack.push(guardKey);
      const r = this.evalSchema(target.schema, instancePath, instance, target.base, errors, stack);
      stack.pop();
      if (!r.valid) return { valid: false, annot };
      mergeAnnot(annot, r.annot);
    }

    // type (supports legacy "any" and schema entries as a compatibility extra)
    if (schema.type !== undefined) {
      const types = Array.isArray(schema.type) ? schema.type as unknown[] : [schema.type as unknown];
      let ok = false;
      for (const t of types) {
        if (typeof t === 'string') {
          if (t === 'any' || typeMatches(t, instance)) { ok = true; break; }
        } else if (typeof t === 'object' && t !== null) {
          const tmp: ValidationError[] = [];
          const r = this.evalSchema(t as Schema, instancePath, instance, localBase, tmp, stack);
          if (r.valid) { ok = true; break; }
        }
      }
      if (!ok) add('type', { expected: types, actual: typeOf(instance) });
    }
    // const / enum
    if ('const' in schema && !jsonEqual(instance, schema.const)) add('const', { allowed: schema.const });
    if (Array.isArray(schema.enum) && !schema.enum.some((e) => jsonEqual(instance, e))) add('enum', { allowed: schema.enum });

    const numerics = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'];
    if (typeof instance === 'number') {
      if (typeof schema.minimum === 'number' && instance < schema.minimum) add('minimum', { limit: schema.minimum });
      if (typeof schema.maximum === 'number' && instance > schema.maximum) add('maximum', { limit: schema.maximum });
      if (typeof schema.exclusiveMinimum === 'number' && instance <= schema.exclusiveMinimum) add('exclusiveMinimum', { limit: schema.exclusiveMinimum });
      if (typeof schema.exclusiveMaximum === 'number' && instance >= schema.exclusiveMaximum) add('exclusiveMaximum', { limit: schema.exclusiveMaximum });
      if (schema.exclusiveMinimum === true && typeof schema.minimum === 'number' && instance <= schema.minimum) add('exclusiveMinimum', { limit: schema.minimum });
      if (schema.exclusiveMaximum === true && typeof schema.maximum === 'number' && instance >= schema.maximum) add('exclusiveMaximum', { limit: schema.maximum });
      if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0) {
        if (!isMultiple(instance, schema.multipleOf)) add('multipleOf', { factor: schema.multipleOf });
      }
    }
    if (typeof instance === 'string') {
      if (typeof schema.minLength === 'number' && [...instance].length < schema.minLength) add('minLength', { limit: schema.minLength });
      if (typeof schema.maxLength === 'number' && [...instance].length > schema.maxLength) add('maxLength', { limit: schema.maxLength });
      if (typeof schema.pattern === 'string' && !patternMatcher(schema.pattern).match(instance)) add('pattern', { pattern: schema.pattern });
      if (this.assertFormats && typeof schema.format === 'string') {
        const ok = checkFormat(schema.format, instance);
        if (ok === false) add('format', { format: schema.format });
      }
    }
    if (Array.isArray(instance)) {
      if (typeof schema.minItems === 'number' && instance.length < schema.minItems) add('minItems', { limit: schema.minItems });
      if (typeof schema.maxItems === 'number' && instance.length > schema.maxItems) add('maxItems', { limit: schema.maxItems });
      if (schema.uniqueItems === true) {
        for (let i = 0; i < instance.length; i += 1)
          for (let j = i + 1; j < instance.length; j += 1)
            if (jsonEqual(instance[i], instance[j])) { add('uniqueItems', { index: j, duplicateOf: i }); i = instance.length; break; }
      }
    }

    // object keywords
    if (isObject(instance)) {
      if (Array.isArray(schema.required)) {
        for (const req of schema.required as string[])
          if (!Object.prototype.hasOwnProperty.call(instance, req)) add('required', { missing: req });
      }

      if (typeof schema.minProperties === 'number' && Object.keys(instance).length < schema.minProperties) add('minProperties', { limit: schema.minProperties });
      if (typeof schema.maxProperties === 'number' && Object.keys(instance).length > schema.maxProperties) add('maxProperties', { limit: schema.maxProperties });
      if (isObject(schema.properties)) {
        for (const [k, sub] of Object.entries(schema.properties)) {
          if (Object.prototype.hasOwnProperty.call(instance, k)) {
            annot.props.add(k);
            inner(sub as Schema, childPath(instancePath, k), instance[k], localBase);
          } else if (isObject(sub) && (sub as SchemaObject).required === true) {
            // legacy draft-04 style: `required: true` on a property schema
            add('required', { missing: k });
          }
        }
      }
      if (isObject(schema.patternProperties)) {
        for (const [pat, sub] of Object.entries(schema.patternProperties)) {
          const matches = patternMatcher(pat).match;
          for (const k of Object.keys(instance)) {
            if (matches(k)) { annot.props.add(k); inner(sub as Schema, childPath(instancePath, k), instance[k], localBase); }
          }
        }
      }
      if (schema.additionalProperties !== undefined) {
        const known = new Set<string>(Object.keys((schema.properties as object) || {}));
        const pats = Object.keys((schema.patternProperties as object) || {}).map((p) => patternMatcher(p).match);
        for (const k of Object.keys(instance)) {
          if (known.has(k) || pats.some((matches) => matches(k))) continue;
          annot.props.add(k);
          check(schema.additionalProperties as Schema, 'additionalProperties', childPath(instancePath, k), instance[k], { property: k });
        }
      }
      if (isObject(schema.dependentSchemas)) {
        for (const [k, sub] of Object.entries(schema.dependentSchemas)) {
          if (Object.prototype.hasOwnProperty.call(instance, k)) {
            const r = inner(sub as Schema, instancePath, instance, localBase);
            if (r.valid) mergeAnnot(annot, r.annot);
          }
        }
      }
      if (isObject(schema.dependentRequired)) {
        for (const [k, reqs] of Object.entries(schema.dependentRequired)) {
          if (!Object.prototype.hasOwnProperty.call(instance, k)) continue;
          for (const rq of reqs as string[]) if (!Object.prototype.hasOwnProperty.call(instance, rq)) add('dependentRequired', { property: k, missing: rq });
        }
      }
      if (schema.propertyNames !== undefined) {
        for (const k of Object.keys(instance)) check(schema.propertyNames as Schema, 'propertyNames', childPath(instancePath, k), k);
      }
    }

    // array keywords
    if (Array.isArray(instance)) {
      if (Array.isArray(schema.prefixItems)) {
        for (let i = 0; i < Math.min((schema.prefixItems as Schema[]).length, instance.length); i += 1) {
          annot.items.add(i);
          check((schema.prefixItems as Schema[])[i] as Schema, 'prefixItems', childPath(instancePath, i), instance[i]);
        }
      }
      // legacy/2019 form: items as an array of schemas (alias for prefixItems)
      const tuple = Array.isArray(schema.items) ? schema.items as Schema[] : null;
      if (tuple) {
        for (let i = 0; i < Math.min(tuple.length, instance.length); i += 1) {
          annot.items.add(i);
          check(tuple[i] as Schema, 'items', childPath(instancePath, i), instance[i]);
        }
        if (schema.additionalItems !== undefined) {
          for (let i = tuple.length; i < instance.length; i += 1) {
            annot.items.add(i);
            check(schema.additionalItems as Schema, 'additionalItems', childPath(instancePath, i), instance[i]);
          }
        }
      }
      if (schema.items !== undefined && !Array.isArray(schema.items)) {
        const start = Array.isArray(schema.prefixItems) ? (schema.prefixItems as Schema[]).length : 0;
        for (let i = start; i < instance.length; i += 1) {
          annot.items.add(i);
          check(schema.items as Schema, 'items', childPath(instancePath, i), instance[i]);
        }
      }
      if (schema.contains !== undefined) {
        const min = typeof schema.minContains === 'number' ? schema.minContains : 1;
        const max = typeof schema.maxContains === 'number' ? schema.maxContains : Infinity;
        let count = 0;
        const matched: number[] = [];
        for (let i = 0; i < instance.length; i += 1) {
          const tmp: ValidationError[] = [];
          const r = this.evalSchema(schema.contains as Schema, childPath(instancePath, i), instance[i], localBase, tmp, stack);
          if (r.valid) { count += 1; matched.push(i); }
        }
        if (count < min) add('contains', { minContains: min, matched: count });
        else if (count > max) add('maxContains', { maxContains: max, matched: count });
        else for (const i of matched) annot.items.add(i);
      }
    }

    // in-place applicators
    if (Array.isArray(schema.allOf)) {
      for (const sub of schema.allOf as Schema[]) {
        const r = inner(sub, instancePath, instance, localBase);
        if (r.valid) mergeAnnot(annot, r.annot);
      }
    }
    if (Array.isArray(schema.anyOf)) {
      let any = false;
      for (const sub of schema.anyOf as Schema[]) {
        const tmp: ValidationError[] = [];
        const r = this.evalSchema(sub, instancePath, instance, localBase, tmp, stack);
        if (r.valid) { any = true; mergeAnnot(annot, r.annot); }
      }
      if (!any) add('anyOf', {});
    }
    if (Array.isArray(schema.oneOf)) {
      let count = 0;
      const good: Annot[] = [];
      for (const sub of schema.oneOf as Schema[]) {
        const tmp: ValidationError[] = [];
        const r = this.evalSchema(sub, instancePath, instance, localBase, tmp, stack);
        if (r.valid) { count += 1; good.push(r.annot); }
      }
      if (count !== 1) add('oneOf', { matched: count });
      else mergeAnnot(annot, good[0]);
    }
    if (schema.not !== undefined) {
      const tmp: ValidationError[] = [];
      const r = this.evalSchema(schema.not as Schema, instancePath, instance, localBase, tmp, stack);
      if (r.valid) add('not', {});
    }
    if (schema.if !== undefined) {
      const tmp: ValidationError[] = [];
      const r = this.evalSchema(schema.if as Schema, instancePath, instance, localBase, tmp, stack);
      if (r.valid) {
        mergeAnnot(annot, r.annot);
        if (schema.then !== undefined) {
          const t = inner(schema.then as Schema, instancePath, instance, localBase);
          if (t.valid) mergeAnnot(annot, t.annot);
        }
      } else if (schema.else !== undefined) {
        const e = inner(schema.else as Schema, instancePath, instance, localBase);
        if (e.valid) mergeAnnot(annot, e.annot);
      }
    }

    // unevaluated* (after everything else at this location)
    if (isObject(instance) && schema.unevaluatedProperties !== undefined) {
      for (const k of Object.keys(instance)) {
        if (!annot.props.has(k)) {
          annot.props.add(k);
          check(schema.unevaluatedProperties as Schema, 'unevaluatedProperties', childPath(instancePath, k), instance[k], { property: k });
        }
      }
    }
    if (Array.isArray(instance) && schema.unevaluatedItems !== undefined) {
      for (let i = 0; i < instance.length; i += 1) {
        if (!annot.items.has(i)) {
          annot.items.add(i);
          check(schema.unevaluatedItems as Schema, 'unevaluatedItems', childPath(instancePath, i), instance[i], { index: i });
        }
      }
    }

    return { valid: errors.length === startErrors, annot };
  }
}

function sortErrors(errors: ValidationError[]): ValidationError[] {
  return [...errors].sort((a, b) =>
    a.instancePath.localeCompare(b.instancePath) || a.keyword.localeCompare(b.keyword));
}

export function validateSchema(schema: Schema, instance: unknown, options: CompileOptions = {}): ValidationResult {
  return new Validator(schema, options).validate(instance);
}

/** Keywords this engine understands; used by the suite runner to skip unsupported groups. */
export const SUPPORTED_KEYWORDS = [
  '$schema', '$id', '$defs', '$ref', '$anchor', '$comment', 'title', 'description', 'default', 'examples',
  'type', 'enum', 'const', 'required', 'properties', 'patternProperties', 'additionalProperties', 'propertyNames',
  'minProperties', 'maxProperties', 'dependentSchemas', 'dependentRequired',
  'prefixItems', 'items', 'contains', 'minContains', 'maxContains', 'minItems', 'maxItems', 'uniqueItems',
  'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'unevaluatedProperties', 'unevaluatedItems',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'pattern',
];
