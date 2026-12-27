// Benchmark: JSON Schema `pattern` validation on adversarial regex families.
// Compares the host RegExp path (backtracking) with the Thompson-NFA path.
// Run: node bench/pattern.mjs
import { patternMatcher } from '../src/regex.ts';

const families = [
  { name: '(a+)+b', note: 'nested quantifier', pattern: '^(a+)+b$', input: (n) => 'a'.repeat(n) + '!' },
  { name: '(a|a)*b', note: 'overlapping alternation', pattern: '^(a|a)*b$', input: (n) => 'a'.repeat(n) + '!' },
  { name: '.*x', note: 'unanchored .* prefix', pattern: '^.*x$', input: (n) => 'a'.repeat(n) + '!' },
];

const host = (pattern) => {
  const re = new RegExp(pattern, 'u');
  return (s) => re.test(s);
};
const nfa = (pattern) => patternMatcher(pattern).match;

const time = (fn, s) => {
  const t = process.hrtime.bigint();
  const r = fn(s);
  return { ms: Number(process.hrtime.bigint() - t) / 1e6, r };
};

const num = (x) => (x < 0.01 ? x.toExponential(1) : x.toFixed(2));

console.log('## Host RegExp vs NFA on the same input\n');
console.log('| family | n | host RegExp ms | NFA ms | host result | NFA result |');
console.log('|---|---:|---:|---:|---|---|');
for (const fam of families) {
  const h = host(fam.pattern);
  const n = nfa(fam.pattern);
  for (const len of [10, 14, 18, 22]) {
    const s = fam.input(len);
    const hr = time(h, s);
    const nr = time(n, s);
    console.log(`| \`${fam.name}\` | ${len} | ${num(hr.ms)} | ${num(nr.ms)} | ${hr.r} | ${nr.r} |`);
  }
}

console.log('\n## NFA scaling on the same catastrophic inputs (host RegExp does not finish these)\n');
console.log('| family | n | NFA ms | NFA result |');
console.log('|---|---:|---:|---|');
for (const fam of families) {
  const n = nfa(fam.pattern);
  for (const len of [100, 1000, 4000]) {
    const nr = time(n, fam.input(len));
    console.log(`| \`${fam.name}\` | ${len} | ${num(nr.ms)} | ${nr.r} |`);
  }
}
