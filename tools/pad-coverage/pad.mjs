// Parsing and expansion rules for NYC Planning's Property Address Directory (PAD, "Bytes of the Big Apple").
// Pure functions only: no network or file access, so they can be unit-tested against a small fixture.
//
// References (PAD 26c zip): "Bytes of the Big Apple Property Address Directory.pdf" (field and type-code definitions),
// "SND_metadata.pdf"; and NYC Planning's GeoSearch normalizer (github.com/NYCPlanning/labs-geosearch-pad-normalize),
// whose classification rules are reproduced in geosearchForms() to *predict* which PAD rows reach the search index.

export const BOROUGHS = Object.freeze({ 1: 'Manhattan', 2: 'Bronx', 3: 'Brooklyn', 4: 'Queens', 5: 'Staten Island' });
export const BOROUGH_CODES = Object.freeze(Object.keys(BOROUGHS));

// ADR addrtype codes. Blank..X are defined in the PAD guide shipped in the 26c zip. U and T appear in the data but are
// not in that guide; their labels below describe what the 26c rows contain (observed), not an official definition.
export const ADDRESS_TYPES = Object.freeze({
  '': { kind: 'real', label: 'Real address range', addressable: true },
  V: { kind: 'vanity', label: 'Vanity address', addressable: true },
  Q: { kind: 'pseudo', label: 'Pseudo-address range (vacant frontage, no official status)', addressable: false },
  R: { kind: 'vanity-real-street', label: 'Real street of a vanity address (no house number)', addressable: false },
  B: { kind: 'naub', label: 'Non-addressable unnamed building (NAUB)', addressable: false },
  W: { kind: 'blank-wall', label: 'Blank-wall building frontage', addressable: false },
  F: { kind: 'vacant-frontage', label: 'Vacant street frontage', addressable: false },
  G: { kind: 'nap-complex', label: 'Non-addressable place name of a complex', addressable: false },
  N: { kind: 'nap-simplex', label: 'Non-addressable place name of a simplex', addressable: false },
  X: { kind: 'nap-constituent', label: 'Non-addressable place name of a constituent entity', addressable: false },
  U: { kind: 'undocumented-U', label: 'Undocumented type U (observed: transit stations, skyways)', addressable: false },
  T: { kind: 'undocumented-T', label: 'Undocumented type T (observed: tunnels, bridges)', addressable: false },
});
export function addressType(code) {
  const key = String(code ?? '').trim();
  return ADDRESS_TYPES[key] || { kind: `unknown-${key}`, label: `Unknown type ${key}`, addressable: false };
}

// HNS suffix codes -> display suffix. Letters A..Z use MB..OJ; the rest is GeoSearch's suffix_lookup.csv (26c).
const LETTER_CODES = ['MB', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MI', 'MJ', 'NB', 'NC', 'ND', 'NE', 'NF', 'NG', 'NH', 'NI',
  'NJ', 'OC', 'OD', 'OE', 'OF', 'OG', 'OH', 'OI', 'OJ'];
export const SUFFIX_CODES = Object.freeze({
  AA: '', AB: 'FRONT', AC: 'REAR', AD: 'FRONT-A', AE: 'FRONT-B', AF: 'REAR-A', AG: 'REAR-B', AH: '1/2', AI: '1/2-A',
  AJ: '1/2-B', AK: '1/2FRTA', AL: '1/2FRTB', AM: '1/2REARA', AN: '1/2REARB', AO: 'NORTH', AP: 'SOUTH', BA: '1/2FRONT',
  BC: 'INTER-A', BD: 'INTER-B', BE: 'INTER-C', BF: 'AIR RGTS', BG: 'COMMERCE', BH: 'GARAGE', BI: 'UNDRGRND', BJ: '1/3',
  BK: '1/4', BL: 'WEST', BM: 'EAST', BN: '1/2-C', BO: '1/2-D', BP: '1/2-E', B1: '1/2REAR', CA: '1/2GARAG', CB: 'INTER',
  CD: 'AA', CE: '1/2 R A', CF: '1/2 R B', CG: '1/2 FRT', CH: '1/2 GAR', CI: '1/2 FRTA', CJ: '1/2 FRTB', CK: '1/2 REAR',
  CL: 'FRONT A', CM: 'FRONT B', CN: 'INTER A', CO: 'INTER B', CP: 'INTER C', C2: '1/5', D1: 'REAR A', D2: 'REAR B',
  D3: '1/2 A', D4: '1/2 B', D5: '1/2 C', D6: '1/2 D', D7: '1/2 E', D8: 'A GARAGE', DH: 'A GARAGE', DI: '3/4', DJ: 'AF',
  DK: 'AS', DL: 'BB', DM: 'SF', DN: 'ED', DO: 'BA', DP: 'B GARAGE', EA: 'C GARAGE', EB: 'E-BLDG', EC: 'E BLDG',
  ED: 'W-BLDG', EE: 'W BLDG',
  ...Object.fromEntries(LETTER_CODES.map((code, i) => [code, String.fromCharCode(65 + i)])),
});
export const letterIndex = code => LETTER_CODES.indexOf(code);

/** One CSV record (PAD quotes every field; commas and doubled quotes inside quotes are honoured). */
export function parseCsvLine(line) {
  if (line.endsWith('\r')) line = line.slice(0, -1);
  // Fast path for PAD's all-quoted rows without embedded quotes.
  if (line.length > 1 && line[0] === '"' && line.at(-1) === '"' && !line.includes('""', 1) &&
      line.split('"').length - 1 === 2 * line.split('","').length) return line.slice(1, -1).split('","');
  const out = [];
  let i = 0, field = '', quoted = false;
  while (i <= line.length) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      if (c === undefined) throw new Error('Unterminated quoted CSV field');
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { quoted = true; i++; continue; }
    if (c === ',' || c === undefined) { out.push(field); field = ''; i++; continue; }
    if (c === '\r' && i === line.length - 1) { i++; continue; }
    field += c; i++;
  }
  return out;
}
export function rowReader(headerLine) {
  const header = parseCsvLine(headerLine).map(h => h.trim());
  return line => {
    const values = parseCsvLine(line);
    if (values.length !== header.length) throw new Error(`Expected ${header.length} fields, got ${values.length}`);
    const row = {};
    for (let i = 0; i < header.length; i++) row[header[i]] = values[i];
    return row;
  };
}

/** House Number in Sort format: hyphen flag (1), main/prefix (5), post-hyphen (3), suffix code (2). */
export function parseHns(raw) {
  const s = String(raw ?? '');
  if (!/^[01]\d{8}[A-Z0-9]{2}$/.test(s)) return null;
  const suffixCode = s.slice(9, 11);
  return { hyphen: s[0] === '1', main: Number(s.slice(1, 6)), post: Number(s.slice(6, 9)), suffixCode,
    suffix: SUFFIX_CODES[suffixCode] ?? null, letter: letterIndex(suffixCode) >= 0 };
}

/** House Number in Display format, e.g. "120-55", "350A", "2 1/2", "45-58 GARAGE", "319 REAR A". */
export function parseHnd(raw) {
  const text = String(raw ?? '').trim();
  const m = /^(\d+)(?:-(\d+))?(\s*)(.*)$/.exec(text);
  if (!text || !m) return null;
  return { text, prefix: m[1], post: m[2] ?? null, postWidth: m[2]?.length ?? 0, glue: m[3], suffix: m[4] };
}

function formatNumber(main, post, width, glue, suffix) {
  const number = post === null ? String(main) : `${main}-${String(post).padStart(width, '0')}`;
  return suffix ? `${number}${glue}${suffix}` : number;
}

/** Expand one PAD address range into individual display house numbers, following PAD semantics:
 * a range holds every number of one parity between its ends (the PAD guide), Queens-style hyphenated numbers step in
 * the part after the hyphen, and letter-suffix ranges enumerate letters. Returns {numbers, shape, flags} or {error}.
 * Pure: no street, BIN or address-type logic. */
export function expandRange(lhnd, lhns, hhnd, hhns, { maxNumbers = 2000 } = {}) {
  const lo = parseHns(lhns), hi = parseHns(hhns), ld = parseHnd(lhnd), hd = parseHnd(hhnd);
  if (!lo || !hi || !ld || !hd) return { error: 'unparseable-house-number' };
  // A single address is its display text, even when its suffix code is missing from the lookup (e.g. "4135 C GAR").
  if (String(lhns) === String(hhns)) return { numbers: [ld.text], shape: lo.hyphen ? 'single-hyphenated' : 'single', flags: [] };
  if (lo.suffix === null || hi.suffix === null) return { error: 'unknown-suffix-code' };
  if (lo.hyphen !== hi.hyphen) return { error: 'mixed-hyphenation' };
  const flags = [];
  const width = Math.max(ld.postWidth, hd.postWidth, lo.hyphen ? 2 : 0);
  const glue = ld.glue || hd.glue;
  const step = 2;
  // Number part (ignoring the suffix) as [main, post] pairs, in PAD sort order.
  const numbers = [];
  const lowKey = lo.main * 1000 + lo.post, highKey = hi.main * 1000 + hi.post;
  if (lowKey > highKey) return { error: 'descending-range' };
  if (lo.hyphen) {
    if (lo.main !== hi.main) flags.push('cross-prefix');
    const parity = lo.post % 2, maxPost = 10 ** width - 1;
    for (let main = lo.main; main <= hi.main; main++) {
      let start = main === lo.main ? lo.post : parity;
      const end = main === hi.main ? hi.post : maxPost - ((maxPost - parity) % 2);
      if ((start - parity) % 2) start++;
      for (let post = start; post <= end; post += step) {
        numbers.push([main, post]);
        if (numbers.length > maxNumbers) return { error: 'range-too-large' };
      }
    }
    if ((hi.post - lo.post) % 2) flags.push('parity-mismatch');
  } else {
    if ((hi.main - lo.main) % 2) flags.push('parity-mismatch');
    for (let main = lo.main; main <= hi.main; main += step) {
      numbers.push([main, null]);
      if (numbers.length > maxNumbers) return { error: 'range-too-large' };
    }
  }
  const sameNumber = lowKey === highKey;
  let suffixes;
  if (lo.suffixCode === hi.suffixCode) suffixes = [lo.suffix];
  else if (lo.letter && hi.letter) {
    const a = letterIndex(lo.suffixCode), b = letterIndex(hi.suffixCode);
    if (a > b) return { error: 'descending-suffix' };
    suffixes = Array.from({ length: b - a + 1 }, (_, i) => String.fromCharCode(65 + a + i));
    if (!sameNumber) flags.push('number-and-letter-range');
  } else return { error: 'mixed-suffix-range' };
  const out = [];
  for (const [main, post] of numbers) for (const suffix of suffixes) out.push(formatNumber(main, post, width, glue || '', suffix));
  if (out.length > maxNumbers) return { error: 'range-too-large' };
  const shape = sameNumber ? 'letter-suffix-range' : lo.hyphen ? 'hyphenated-range' : 'numeric-range';
  return { numbers: out, shape: lo.suffixCode !== 'AA' && suffixes.length === 1 ? `${shape}-with-suffix` : shape, flags };
}

/** Predict the house-number forms GeoSearch's normalizer (labs-geosearch-pad-normalize, 26c) emits for an ADR row,
 * following _filter.R, _classify.R and _functions.R. Returns {forms} or {dropped: reason}. This is a model of an
 * external pipeline, used as an estimate and checked with a small live spot check; it is not the search index itself.
 * Coordinates and the street-name join are evaluated separately by the caller. */
export function geosearchForms(row) {
  const type = String(row.addrtype ?? '').trim();
  if (['W', 'F', 'B'].includes(type)) return { dropped: 'filtered-type' };
  const lo = parseHns(row.lhns), hi = parseHns(row.hhns);
  const blank = !String(row.lhns ?? '').trim() && !String(row.hhns ?? '').trim();
  if (row.lhns === row.hhns) {
    if (blank) return { forms: [], nonAddressable: true };   // NAP-style rows: named place, no house number
    const text = String(row.lhnd).trim();
    return { forms: text.includes('-') ? [text, text.replace(/-/g, '')] : [text] };
  }
  if (['G', 'N', 'X'].includes(type)) return { forms: [], nonAddressable: true };
  if (!lo || !hi) return { dropped: 'unclassified-range' };
  const loSuffix = lo.suffix || null, hiSuffix = hi.suffix || null;   // '' (AA) becomes NA in the R pipeline
  const lnum = Number(String(row.lhnd).replace(/\D+/g, '')), hnum = Number(String(row.hhnd).replace(/\D+/g, ''));
  const seq = (a, b) => { const out = []; for (let n = Math.min(a, b); n <= Math.max(a, b); n += 2) out.push(n); return out; };
  if (!lo.hyphen && !loSuffix && !hiSuffix) return { forms: seq(lo.main, hi.main).map(String) };
  const hyphenate = n => { const s = String(n), k = String(lo.main).length; return `${s.slice(0, k)}-${s.slice(k)}`; };
  if (lo.hyphen && String(row.lhnd).trim() !== String(row.hhnd).trim() && !loSuffix && !hiSuffix) {
    const nums = seq(lnum, hnum);
    return { forms: [...nums.map(hyphenate), ...nums.map(String)] };
  }
  const letters = (a, b) => {
    const i = a.charCodeAt(0) - 65, j = b.charCodeAt(0) - 65;
    return Array.from({ length: j - i + 1 }, (_, k) => String.fromCharCode(65 + i + k));
  };
  if (!lo.hyphen && lo.letter) {
    if (!hi.letter) return { dropped: 'unclassified-range' };
    const ls = letters(loSuffix, hiSuffix), nums = seq(lnum, hnum);
    return { forms: ls.flatMap(l => nums.map(n => `${n}${l}`)) };
  }
  if (lo.hyphen && lo.letter && hi.letter) {
    const ls = letters(loSuffix, hiSuffix), nums = seq(lnum, hnum);
    return { forms: [...ls.flatMap(l => nums.map(n => `${n}${l}`)), ...ls.flatMap(l => nums.map(n => `${hyphenate(n)}${l}`))] };
  }
  return { dropped: 'unclassified-range' };
}

/** BIN quality relative to the address's borough. The app's own check is /^[1-5]\d{6}$/ (appAccepts). */
export function classifyBin(raw, borough) {
  const bin = String(raw ?? '').trim();
  const appAccepts = /^[1-5]\d{6}$/.test(bin);
  if (!/^\d{7}$/.test(bin)) return { status: 'malformed', appAccepts };
  if (/^[1-5]0{6}$/.test(bin)) return { status: 'placeholder', appAccepts };   // PAD: an empty BIN is borough + zeros
  if (!appAccepts) return { status: 'malformed', appAccepts };
  if (borough && bin[0] !== String(borough)) return { status: 'borough-mismatch', appAccepts };
  if (bin[1] === '9') return { status: 'temporary', appAccepts };   // PAD guide: DCP temporary BINs use 9 as digit two
  return { status: 'valid', appAccepts };
}

/** Street Name Dictionary (snd<version>cow.txt) type-1 record. Layout from GeoSearch's _load_data.R and SND metadata. */
export function parseSndLine(line) {
  if (line[0] !== '1' || line.length < 44) return null;
  const boro = line[1], sc5 = line.slice(37, 42), lgc = line.slice(42, 44);
  if (!/^[1-5]$/.test(boro) || !/^\d{5}$/.test(sc5) || !/^\d{2}$/.test(lgc)) return null;
  return { boro, name: normalizeStreet(line.slice(2, 34)), primary: line[34] === 'P', principal: line[35] === 'F',
    sc5, lgc, b7sc: `${boro}${sc5}${lgc}` };
}
export function normalizeStreet(name) { return String(name ?? '').trim().replace(/\s+/g, ' ').toUpperCase(); }

/** PAD validlgcs: up to four two-digit Local Group Codes packed into eight characters. */
export function splitLgcs(raw) {
  const s = String(raw ?? '').replace(/\s+$/, '');
  const out = [];
  for (let i = 0; i + 2 <= s.length; i += 2) if (/^\d{2}$/.test(s.slice(i, i + 2))) out.push(s.slice(i, i + 2));
  return out;
}

/** Canonical address key: borough + five-digit street code + display house number. */
export const addressKey = (boro, sc5, houseNumber) => `${boro}|${sc5}|${houseNumber}`;
