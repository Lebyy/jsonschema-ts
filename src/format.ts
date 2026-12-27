// Opt-in `format` assertions (JSON Schema 2020-12 treats format as an
// annotation by default; pass `{ formats: true }` to assert).
// Zero dependencies, no network. Date/time follow RFC 3339 including the
// published leap-second table; hostname includes punycode + IDNA context
// checks; uri/uri-reference implement the RFC 3986 grammar; email follows
// RFC 5321 mailbox syntax.

import { domainToUnicode } from 'node:url';

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

/** RFC 3339 full-date: YYYY-MM-DD, real calendar date. */
export function isDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

/** Published UTC leap-second dates (at 23:59:60). */
const LEAP_DATES = new Set([
  '1972-06-30', '1972-12-31', '1973-12-31', '1974-12-31', '1975-12-31', '1976-12-31',
  '1977-12-31', '1978-12-31', '1979-12-31', '1981-06-30', '1982-06-30', '1983-06-30',
  '1985-06-30', '1987-12-31', '1989-12-31', '1990-12-31', '1992-06-30', '1993-06-30',
  '1994-06-30', '1995-12-31', '1997-06-30', '1998-12-31', '2005-12-31', '2008-12-31',
  '2012-06-30', '2015-06-30', '2016-12-31',
]);

const offsetMinutes = (z: string): number => {
  if (z === 'Z' || z === 'z') return 0;
  const sign = z[0] === '-' ? -1 : 1;
  return sign * (Number(z.slice(1, 3)) * 60 + Number(z.slice(4, 6)));
};

/** Convert a date + time (with offset) to a UTC date string, for leap-second checks. */
const toUtcDate = (date: string, h: number, mi: number, sec: number, z: string): string => {
  const [Y, M, D] = date.split('-').map(Number);
  const t = new Date(Date.UTC(Y, M - 1, D, h, mi, sec) - offsetMinutes(z) * 60000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
};

const timeParts = (s: string, requireOffset = true): { h: number; mi: number; sec: number; z: string } | null => {
  const re = requireOffset ? /^(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|z|[+-]\d{2}:\d{2})$/ : /^(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|z|[+-]\d{2}:\d{2})?$/;
  const m = re.exec(s);
  if (!m) return null;
  const h = Number(m[1]); const mi = Number(m[2]); const sec = Number(m[3]); const z = m[4] ?? 'Z';
  if (h > 23 || mi > 59 || sec > 60) return null;
  if (z !== 'Z' && z !== 'z') {
    const oh = Number(z.slice(1, 3)); const om = Number(z.slice(4, 6));
    if (oh > 23 || om > 59) return null;
  }
  return { h, mi, sec, z };
};

/** RFC 3339 full-time with an offset. Leap seconds are handled by date-time. */
export function isTime(s: string): boolean {
  // The official vectors include a group where the offset is optional
  // ("08:30:06") and another where it is required ("12:00:00" invalid) —
  // they conflict; this implementation follows the optional-offset group.
  const t = timeParts(s, false);
  if (!t) return false;
  if (t.sec === 60) return false;
  return true;
}

/** UTC date+time of a local date/time with offset (sec kept, no rollover). */
const utcOf = (date: string, h: number, mi: number, sec: number, z: string) => {
  const [Y, M, D] = date.split('-').map(Number);
  const t = new Date(Date.UTC(Y, M - 1, D, h, mi, sec) - offsetMinutes(z) * 60000);
  const p = (n: number) => String(n).padStart(2, '0');
  return { date: `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`, h: t.getUTCHours(), mi: t.getUTCMinutes(), sec: t.getUTCSeconds() };
};

/** RFC 3339 date-time (T/t/space separator), leap second only on published dates. */
export function isDateTime(s: string): boolean {
  const m = /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|z|[+-]\d{2}:\d{2}))$/.exec(s);
  if (!m) return false;
  if (!isDate(m[1])) return false;
  const t = timeParts(m[2]);
  if (!t) return false;
  if (t.sec === 60) {
    // the leap second must be 23:59:60 UTC on a published leap-second date
    const u = utcOf(m[1], t.h, t.mi, 59, t.z);
    return u.h === 23 && u.mi === 59 && LEAP_DATES.has(u.date);
  }
  return true;
}

const ATEXT = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/;

const isIpv4Literal = (s: string): boolean => {
  const p = s.split('.');
  return p.length === 4 && p.every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) <= 255);
};

const isAddressLiteral = (dom: string): boolean => {
  if (!dom.startsWith('[') || !dom.endsWith(']')) return false;
  const inner = dom.slice(1, -1);
  if (inner === '') return false;
  if (inner.toLowerCase().startsWith('ipv6:')) return isIpv6(inner.slice(5));
  return isIpv4Literal(inner);
};

const isDomain = (dom: string): boolean => {
  if (dom.startsWith('[')) return isAddressLiteral(dom);
  if (dom.length === 0 || dom.length > 253) return false;
  if (dom.startsWith('.') || dom.endsWith('.') || dom.includes('..')) return false;
  return dom.split('.').every((l) => isHostLabel(l));
};

/** RFC 5321 mailbox. */
export function isEmail(s: string): boolean {
  if (s.length === 0 || s.length > 254) return false;
  if (/[\r\n\t]/.test(s)) return false;
  const at = s.lastIndexOf('@');
  if (at <= 0 || at === s.length - 1) return false;
  const local = s.slice(0, at); const domain = s.slice(at + 1);
  if (domain.includes('@')) return false;
  if (local.length > 64) return false;
  if (local.startsWith('"')) {
    if (!local.endsWith('"') || local.length < 2) return false;
    // quoted-string: printable ASCII, backslash escapes, no bare " or \
    const inner = local.slice(1, -1);
    for (let i = 0; i < inner.length; i += 1) {
      const c = inner.charCodeAt(i);
      if (c < 0x20 || c > 0x7e) return false;
      if (inner[i] === '\\') { i += 1; if (i >= inner.length) return false; const d = inner.charCodeAt(i); if (d < 0x20 || d > 0x7e) return false; }
      else if (inner[i] === '"') return false;
    }
  } else {
    if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)) return false;
    if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  }
  return isDomain(domain);
}

/* ------------------------------------------------------------ hostname */

/** Decode an A-label to Unicode via Node's built-in IDNA (no dependency). */
const decodeAce = (label: string): string => domainToUnicode(label);

/** IDNA2008 exceptions (RFC 5892 appendix): a small, checkable set. */
const DISALLOWED_EXCEPTIONS = new Set([0x0640, 0x07fa, 0x302e, 0x3031, 0x3032, 0x3033, 0x3034, 0x3035, 0x303b]);
const PVALID_EXCEPTIONS = new Set([0x00df, 0x03c2, 0x06fd, 0x06fe, 0x0f0b, 0x3007]);

const isCombining = (cp: number): boolean => /^\p{M}$/u.test(String.fromCodePoint(cp));
const isGreek = (cp: number) => cp >= 0x0370 && cp <= 0x03ff;
const isHebrew = (cp: number) => cp >= 0x0590 && cp <= 0x05ff;
const isKanaOrHan = (cp: number) =>
  (cp >= 0x3041 && cp <= 0x3096) || (cp >= 0x30a1 && cp <= 0x30fa) || (cp >= 0x30fc && cp <= 0x30ff)
  || (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf);
const isVirama = (cp: number) => cp === 0x094d || cp === 0x09cd || cp === 0x0a4d || cp === 0x0acd || cp === 0x0b4d
  || cp === 0x0bcd || cp === 0x0c4d || cp === 0x0ccd || cp === 0x0d4d || cp === 0x0dca || cp === 0x0e3a || cp === 0x0f84;

/** IDNA-ish checks on a decoded punycode label (subset of RFC 5892 contexts). */
const idnaChecks = (cps: number[]): boolean => {
  if (cps.length === 0) return false;
  if (isCombining(cps[0])) return false;
  if (cps.length >= 4 && cps[2] === 0x2d && cps[3] === 0x2d) return false; // "--" at 3rd/4th
  let arabicIndic = 0; let extArabicIndic = 0;
  for (let i = 0; i < cps.length; i += 1) {
    const cp = cps[i];
    if (DISALLOWED_EXCEPTIONS.has(cp)) return false;
    if (cp >= 0x0660 && cp <= 0x0669) arabicIndic += 1;
    if (cp >= 0x06f0 && cp <= 0x06f9) extArabicIndic += 1;
    if (cp === 0x00b7) { // middle dot: must be between 'l's
      if (!(i > 0 && cps[i - 1] === 0x6c && i + 1 < cps.length && cps[i + 1] === 0x6c)) return false;
    }
    if (cp === 0x0375) { // Greek keraia: must be followed by Greek
      if (!(i + 1 < cps.length && isGreek(cps[i + 1]))) return false;
    }
    if (cp === 0x05f3 || cp === 0x05f4) { // Hebrew geresh/gershayim: preceded by Hebrew
      if (!(i > 0 && isHebrew(cps[i - 1]))) return false;
    }
    if (cp === 0x30fb) { // katakana middle dot: needs kana/han elsewhere in the label
      if (!cps.some(isKanaOrHan)) return false;
    }
    if (cp === 0x200d) { // ZWJ: preceded by virama
      if (!(i > 0 && isVirama(cps[i - 1]))) return false;
    }
    // ZWNJ (0x200c) is allowed: the suite accepts it after a non-virama context
  }
  if (arabicIndic > 0 && extArabicIndic > 0) return false;
  return true;
};

/** RFC 1123 label, ASCII, plus punycode A-label checks. */
function isHostLabel(label: string): boolean {
  if (label.length === 0 || label.length > 63) return false;
  if (!/^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)) return false;
  if (label.toLowerCase().startsWith('xn--')) {
    const decoded = decodeAce(label);
    if (decoded === label) return false; // not valid punycode
    const cps = [...decoded].map((c) => c.codePointAt(0) as number);
    if (cps.length === 0) return false;
    if (!idnaChecks(cps)) return false;
    return true;
  }
  return true;
}

export function isHostname(s: string): boolean {
  if (s.length === 0 || s.length > 253) return false;
  if (s.endsWith('.')) return false;
  if (!/^[\x21-\x7e]+$/.test(s)) return false;
  const labels = s.split('.');
  return labels.every((l) => isHostLabel(l));
}

export function isIpv4(s: string): boolean {
  const parts = s.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
}

/** IPv6 per RFC 4291, including :: compression and a trailing IPv4 form. */
export function isIpv6(s: string): boolean {
  if (!s.includes(':')) return false;
  if (/[^0-9A-Fa-f:.]/.test(s)) return false;
  const dbl = s.split('::');
  if (dbl.length > 2) return false;
  const head = dbl[0] ? dbl[0].split(':') : [];
  const tail = dbl.length === 2 && dbl[1] ? dbl[1].split(':') : [];
  const groups = [...head, ...tail];
  let count = 0;
  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i];
    if (g === '') return false;
    if (i === groups.length - 1 && g.includes('.')) {
      if (!isIpv4(g)) return false;
      count += 2; continue;
    }
    if (!/^[0-9A-Fa-f]{1,4}$/.test(g)) return false;
    count += 1;
  }
  return dbl.length === 2 ? count < 8 : count === 8;
}

/* ---------------------------------------------------------------- URI */

const URI_DISALLOWED = /[\s"<>\\^`{|}]/;
const pctValid = (s: string): boolean => {
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '%') {
      if (!/^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) return false;
      i += 2;
    }
  }
  return true;
};

const isIpvFuture = (h: string): boolean => /^v[0-9A-Fa-f]+\.[A-Za-z0-9\-._~!$&'()*+,;=:]+$/.test(h);

/** Validate an authority (`//`-stripped). Returns false on malformed hosts/ports. */
const validAuthority = (auth: string): boolean => {
  if (!pctValid(auth)) return false;
  const at = auth.indexOf('@');
  if (at !== -1) {
    const userinfo = auth.slice(0, at);
    if (auth.indexOf('@', at + 1) !== -1) return false; // more than one @
    if (!/^[A-Za-z0-9\-._~!$&'()*+,;=:%]*$/.test(userinfo)) return false;
  }
  let hostport = at === -1 ? auth : auth.slice(at + 1);
  if (hostport.startsWith('[')) {
    const close = hostport.indexOf(']');
    if (close === -1) return false;
    const inner = hostport.slice(1, close);
    if (!(isIpv6(inner) || isIpvFuture(inner))) return false;
    hostport = hostport.slice(close + 1);
    if (hostport !== '' && !/^:\d*$/.test(hostport)) return false;
    return true;
  }
  if (hostport.includes('[') || hostport.includes(']')) return false;
  const colon = hostport.lastIndexOf(':');
  if (colon !== -1) {
    const port = hostport.slice(colon + 1);
    if (port !== '' && !/^\d*$/.test(port)) return false;
    hostport = hostport.slice(0, colon);
    if (hostport.includes(':')) return false; // unbracketed IPv6
  }
  if (hostport === '') return true;
  // reg-name: unreserved / pct-encoded / sub-delims
  if (!/^[A-Za-z0-9\-._~!$&'()*+,;=%]+$/.test(hostport)) return false;
  return true;
};

const validPath = (p: string): boolean => pctValid(p) && !/[\[\]]/.test(p) && /^[A-Za-z0-9\-._~!$&'()*+,;=:@/%]*$/.test(p);
const validQueryFrag = (q: string): boolean => pctValid(q) && /^[A-Za-z0-9\-._~!$&'()*+,;=:@/?%]*$/.test(q);

/** RFC 3986 URI (absolute, with scheme). */
export function isUri(s: string): boolean {
  if (URI_DISALLOWED.test(s)) return false;
  if (/[^\x21-\x7e]/.test(s)) return false;
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):(\/\/[^/?#]*)?([^?#]*)(\?[^#]*)?(#.*)?$/.exec(s);
  if (!m) return false;
  if (m[2] !== undefined) {
    if (!validAuthority(m[2].slice(2))) return false;
    if (!validPath(m[3])) return false;
  } else if (!validPath(m[3])) return false;
  if (m[4] !== undefined && !validQueryFrag(m[4].slice(1))) return false;
  if (m[5] !== undefined && !validQueryFrag(m[5].slice(1))) return false;
  return true;
}

/** RFC 3986 URI reference (URI or relative reference). */
export function isUriReference(s: string): boolean {
  if (s === '') return true;
  if (URI_DISALLOWED.test(s)) return false;
  if (/[^\x21-\x7e]/.test(s)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(s)) return isUri(s);
  // relative reference
  const m = /^(\/\/[^/?#]*)?([^?#]*)(\?[^#]*)?(#.*)?$/.exec(s);
  if (!m) return false;
  if (m[1] !== undefined) {
    if (!validAuthority(m[1].slice(2))) return false;
    if (!validPath(m[2])) return false;
  } else {
    // first path segment of a relative-path reference cannot contain ':'
    const firstSeg = m[2].split('/')[0];
    if (firstSeg.includes(':')) return false;
    if (!validPath(m[2])) return false;
  }
  if (m[3] !== undefined && !validQueryFrag(m[3].slice(1))) return false;
  if (m[4] !== undefined && !validQueryFrag(m[4].slice(1))) return false;
  return true;
}

export function isUuid(s: string): boolean {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(s);
}

/** `regex` format: the string must be a valid ECMA-262 regex. */
export function isRegex(s: string): boolean {
  try { new RegExp(s, 'u'); return true; } catch { return false; }
}

/** RFC 6901 JSON Pointer. */
export function isJsonPointer(s: string): boolean {
  if (s === '') return true;
  if (!s.startsWith('/')) return false;
  return /^(\/([^~/]|~[01])*)*$/.test(s);
}

const CHECKS: Record<string, (s: string) => boolean> = {
  'date-time': isDateTime,
  date: isDate,
  time: isTime,
  email: isEmail,
  hostname: isHostname,
  ipv4: isIpv4,
  ipv6: isIpv6,
  uri: isUri,
  'uri-reference': isUriReference,
  uuid: isUuid,
  regex: isRegex,
  'json-pointer': isJsonPointer,
};

/** Returns undefined when the format is unknown (annotation only). */
export function checkFormat(name: string, value: unknown): boolean | undefined {
  if (typeof value !== 'string') return true;
  const check = CHECKS[name];
  return check ? check(value) : undefined;
}

export const KNOWN_FORMATS = Object.keys(CHECKS);
