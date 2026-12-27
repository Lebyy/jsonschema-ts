// A small linear-time regular-expression engine (Thompson NFA simulation).
// No backtracking: matching a pattern against a string of length n is O(n * m)
// where m is the number of NFA states, regardless of the pattern's shape.
//
// Supported syntax (enough for JSON Schema `pattern` / `patternProperties`):
//   literals, `.`, `^`, `$`, character classes `[abc]`, `[^a-z]`, escapes
//   `\d \D \w \W \s \S \n \t \\ \. ...`, groups `(...)` / `(?:...)`, alternation
//   `|`, quantifiers `* + ? {n} {n,} {n,m}`, and lazy suffixes `*? +? ??`.
// Not supported: backreferences, lookaround, named groups, Unicode property
// escapes (\p{...}).

type Node =
  | { t: 'char'; set: (c: number) => boolean }
  | { t: 'start' }
  | { t: 'end' }
  | { t: 'seq'; items: Node[] }
  | { t: 'alt'; items: Node[] }
  | { t: 'rep'; body: Node; min: number; max: number };

class Parser {
  private i = 0;
  private readonly src: string;
  constructor(src: string) { this.src = src; }

  parse(): Node {
    const n = this.alternation();
    if (this.i < this.src.length) throw new Error(`regex: unexpected '${this.src[this.i]}' at ${this.i}`);
    return n;
  }

  private alternation(): Node {
    const items: Node[] = [this.sequence()];
    while (this.src[this.i] === '|') { this.i += 1; items.push(this.sequence()); }
    return items.length === 1 ? items[0] : { t: 'alt', items };
  }

  private sequence(): Node {
    const items: Node[] = [];
    while (this.i < this.src.length && this.src[this.i] !== '|' && this.src[this.i] !== ')') {
      items.push(this.quantified());
    }
    return items.length === 1 ? items[0] : { t: 'seq', items };
  }

  private quantified(): Node {
    let atom = this.atom();
    for (;;) {
      const c = this.src[this.i];
      if (c === '*' || c === '+' || c === '?') {
        this.i += 1;
        let min = 0; let max = Infinity;
        if (c === '+') min = 1;
        if (c === '?') { min = 0; max = 1; }
        if (this.src[this.i] === '?') this.i += 1; // lazy suffix: same language
        atom = { t: 'rep', body: atom, min, max };
      } else if (c === '{') {
        const m = /^\{(\d+)(?:,(\d*))?\}/.exec(this.src.slice(this.i));
        if (!m) break;
        this.i += m[0].length;
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : (m[2] === '' ? Infinity : Number(m[2]));
        if (this.src[this.i] === '?') this.i += 1;
        atom = { t: 'rep', body: atom, min, max };
      } else break;
    }
    return atom;
  }

  private atom(): Node {
    const c = this.src[this.i];
    if (c === '(') {
      this.i += 1;
      if (this.src.startsWith('?:', this.i)) this.i += 2;
      else if (this.src[this.i] === '?') throw new Error('regex: lookaround/named groups not supported');
      const inner = this.alternation();
      if (this.src[this.i] !== ')') throw new Error('regex: missing )');
      this.i += 1;
      return inner;
    }
    if (c === '[') return this.charClass();
    if (c === '.') { this.i += 1; return { t: 'char', set: (ch) => ch !== 0x0a && ch !== 0x0d }; }
    if (c === '^') { this.i += 1; return { t: 'start' }; }
    if (c === '$') { this.i += 1; return { t: 'end' }; }
    if (c === '\\') return this.escape();
    if (c === '*' || c === '+' || c === '?') throw new Error(`regex: nothing to repeat at ${this.i}`);
    this.i += 1;
    return { t: 'char', set: (ch) => ch === c.codePointAt(0) };
  }

  private escape(): Node {
    const c = this.src[this.i + 1];
    if (c === 'p' || c === 'P') {
      const m = /^\\([pP])\{([^}]+)\}/.exec(this.src.slice(this.i));
      if (!m) throw new Error('regex: bad \\p escape');
      this.i += m[0].length;
      const neg = m[1] === 'P';
      const set = unicodeProperty(m[2]);
      return { t: 'char', set: neg ? (ch) => !set(ch) : set };
    }
    this.i += 2;
    switch (c) {
      case 'd': return { t: 'char', set: (ch) => ch >= 0x30 && ch <= 0x39 };
      case 'D': return { t: 'char', set: (ch) => !(ch >= 0x30 && ch <= 0x39) };
      case 'w': return { t: 'char', set: isWord };
      case 'W': return { t: 'char', set: (ch) => !isWord(ch) };
      case 's': return { t: 'char', set: isSpace };
      case 'S': return { t: 'char', set: (ch) => !isSpace(ch) };
      case 'n': return { t: 'char', set: (ch) => ch === 0x0a };
      case 't': return { t: 'char', set: (ch) => ch === 0x09 };
      case 'r': return { t: 'char', set: (ch) => ch === 0x0d };
      case 'b': return { t: 'char', set: (ch) => ch === 0x08 };
      case 'f': return { t: 'char', set: (ch) => ch === 0x0c };
      case 'v': return { t: 'char', set: (ch) => ch === 0x0b };
      case '0': return { t: 'char', set: (ch) => ch === 0x00 };
      case undefined: throw new Error('regex: trailing backslash');
      default: return { t: 'char', set: (ch) => ch === c.codePointAt(0) };
    }
  }

  private charClass(): Node {
    this.i += 1; // [
    let negate = false;
    if (this.src[this.i] === '^') { negate = true; this.i += 1; }
    const preds: ((c: number) => boolean)[] = [];
    let first = true;
    while (this.i < this.src.length && (this.src[this.i] !== ']' || first)) {
      first = false;
      const lo = this.classAtom();
      if (this.src[this.i] === '-' && this.src[this.i + 1] !== ']' && this.src[this.i + 1] !== undefined) {
        this.i += 1;
        const hi = this.classAtom();
        const a = lo.single; const b = hi.single;
        if (a === undefined || b === undefined) throw new Error('regex: bad range');
        preds.push((c) => c >= a && c <= b);
      } else preds.push(lo.set);
    }
    if (this.src[this.i] !== ']') throw new Error('regex: missing ]');
    this.i += 1;
    const set = (c: number) => preds.some((p) => p(c));
    return { t: 'char', set: negate ? (c) => !set(c) : set };
  }

  private classAtom(): { set: (c: number) => boolean; single?: number } {
    const c = this.src[this.i];
    if (c === '\\') {
      const n = this.escape();
      if (n.t === 'char') return { set: n.set };
      throw new Error('regex: bad class escape');
    }
    this.i += 1;
    const code = c.codePointAt(0) as number;
    return { set: (ch) => ch === code, single: code };
  }
}

const LETTER = /^\p{L}$/u;
const NUMBER = /^\p{N}$/u;
const MARK = /^\p{M}$/u;
const PUNCT = /^\p{P}$/u;
const SYMBOL = /^\p{S}$/u;
const SEP = /^\p{Z}$/u;
const CONTROL = /^\p{C}$/u;
const unicodeProperty = (name: string): ((c: number) => boolean) => {
  const n = name.toLowerCase();
  const byCode = (re: RegExp) => (c: number) => re.test(String.fromCodePoint(c));
  if (n === 'l' || n === 'letter') return byCode(LETTER);
  if (n === 'n' || n === 'number') return byCode(NUMBER);
  if (n === 'm' || n === 'mark') return byCode(MARK);
  if (n === 'p' || n === 'punctuation') return byCode(PUNCT);
  if (n === 's' || n === 'symbol') return byCode(SYMBOL);
  if (n === 'z' || n === 'separator') return byCode(SEP);
  if (n === 'c' || n === 'other') return byCode(CONTROL);
  throw new Error(`regex: unsupported Unicode property ${name}`);
};

const isWord = (c: number) => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f;
const isSpace = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0b || c === 0x0c;

/* --------------------------------------------------- NFA compilation */

interface State { char?: (c: number) => boolean; start?: boolean; end?: boolean; out: number[] }

class NFA {
  states: State[] = [];
  start = 0;
  private add(): number { this.states.push({ out: [] }); return this.states.length - 1; }

  build(node: Node): { from: number; to: number } {
    switch (node.t) {
      case 'char': {
        const s = this.add(); this.states[s].char = node.set;
        const e = this.add();
        this.states[s].out.push(e);
        return { from: s, to: e };
      }
      case 'start': { const s = this.add(); this.states[s].start = true; const e = this.add(); this.states[s].out.push(e); return { from: s, to: e }; }
      case 'end': { const s = this.add(); this.states[s].end = true; const e = this.add(); this.states[s].out.push(e); return { from: s, to: e }; }
      case 'seq': {
        if (node.items.length === 0) { const s = this.add(); return { from: s, to: s }; }
        let cur = this.build(node.items[0]);
        for (let i = 1; i < node.items.length; i += 1) {
          const nx = this.build(node.items[i]);
          this.states[cur.to].out.push(nx.from);
          cur = { from: cur.from, to: nx.to };
        }
        return cur;
      }
      case 'alt': {
        const s = this.add(); const e = this.add();
        for (const it of node.items) { const b = this.build(it); this.states[s].out.push(b.from); this.states[b.to].out.push(e); }
        return { from: s, to: e };
      }
      case 'rep': {
        // min copies, then (max-min) optional copies, then a final star
        let cur: { from: number; to: number } | null = null;
        const s = this.add();
        let tail = s;
        for (let i = 0; i < node.min; i += 1) {
          const b = this.build(node.body);
          this.states[tail].out.push(b.from);
          tail = b.to;
        }
        if (node.max === Infinity) {
          const b = this.build(node.body);
          this.states[tail].out.push(b.from);
          const loopEnd = this.add();
          this.states[b.to].out.push(b.from);
          this.states[tail].out.push(loopEnd);
          this.states[b.to].out.push(loopEnd);
          tail = loopEnd;
        } else {
          for (let i = node.min; i < node.max; i += 1) {
            const b = this.build(node.body);
            this.states[tail].out.push(b.from);
            const skip = this.add();
            this.states[tail].out.push(skip);
            this.states[b.to].out.push(skip);
            tail = skip;
          }
        }
        cur = { from: s, to: tail };
        return cur;
      }
    }
  }
}

export class LinearRegex {
  private readonly nfa = new NFA();
  private readonly accept: number;
  private readonly starts: number[] = [];

  constructor(pattern: string) {
    const ast = new Parser(pattern).parse();
    const { from, to } = this.nfa.build(ast);
    this.accept = to;
    this.starts.push(from);
  }

  /** Does the pattern match anywhere in `input`? O(n * states). */
  test(input: string): boolean {
    const { states } = this.nfa;
    let current = this.closure([this.starts[0]], 0);
    for (let i = 0; i < input.length; i += 1) {
      const c = input.codePointAt(i) as number;
      const next: number[] = [];
      for (const s of current) {
        const st = states[s];
        if (st.char && st.char(c)) next.push(...st.out);
      }
      // unanchored: the pattern may also start at the next position
      const started = this.closure([this.starts[0]], i + 1);
      current = this.closure([...next, ...started], i + 1);
      if (current.includes(this.accept)) return true;
    }
    return current.includes(this.accept);
  }

  /** 0-based index of the first match, or -1. */
  search(input: string): number {
    for (let start = 0; start <= input.length; start += 1) {
      if (this.matchAt(input, start)) return start;
    }
    return -1;
  }

  private matchAt(input: string, start: number): boolean {
    const { states } = this.nfa;
    let current = this.closure([this.starts[0]], start);
    for (let i = start; i < input.length; i += 1) {
      const c = input.codePointAt(i) as number;
      const next: number[] = [];
      for (const s of current) {
        const st = states[s];
        if (st.char && st.char(c)) next.push(...st.out);
      }
      current = this.closure(next, i + 1);
      if (current.length === 0) break;
    }
    return current.includes(this.accept);
  }

  private closure(seeds: number[], pos: number): number[] {
    const out = new Set<number>();
    const stack = [...seeds];
    while (stack.length) {
      const s = stack.pop() as number;
      if (out.has(s)) continue;
      const st = this.nfa.states[s];
      // zero-width anchors: ^ only at position 0, $ only at end of input
      if (st.start && pos !== 0) continue;
      if (st.end && pos !== this.lastLength) continue;
      out.add(s);
      // epsilon closure: only follow edges out of states that consume nothing
      if (!st.char) for (const o of st.out) stack.push(o);
    }
    return [...out];
  }

  lastLength = 0;
}

/** A compiled pattern that remembers the last input length for $ checks. */
export function compilePattern(pattern: string): (input: string) => boolean {
  const re = new LinearRegex(pattern);
  return (input: string) => {
    re.lastLength = input.length;
    return re.test(input);
  };
}

export type PatternEngine = { match: (input: string) => boolean; engine: 'nfa' | 'regexp' };

/**
 * Compile a JSON Schema pattern. Uses the linear-time NFA when the pattern is
 * in its supported subset; otherwise falls back to the host RegExp (and says so),
 * so an exotic pattern (backreference, lookaround, named group) still works.
 */
const cache = new Map<string, PatternEngine>();

export function patternMatcher(pattern: string): PatternEngine {
  const hit = cache.get(pattern);
  if (hit) return hit;
  let made: PatternEngine;
  try {
    made = { match: compilePattern(pattern), engine: 'nfa' };
  } catch {
    const re = new RegExp(pattern, 'u');
    made = { match: (input: string) => re.test(input), engine: 'regexp' };
  }
  cache.set(pattern, made);
  return made;
}
