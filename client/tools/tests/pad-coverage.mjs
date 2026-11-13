// PAD parsing, range expansion and corpus rules for the offline address coverage audit (tools/pad-coverage).
// Fixture rows are verbatim excerpts of PAD 26c (bobaadr.txt, snd26Ccow.txt); no network or downloads are needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addressType, classifyBin, expandRange, geosearchForms, parseCsvLine, parseHnd, parseHns, parseSndLine,
  rowReader, splitLgcs } from '../../../tools/pad-coverage/pad.mjs';
import { AddressCorpus, addressBin, buildSndIndex, footprintStatus, geosearchPrediction } from '../../../tools/pad-coverage/corpus.mjs';
import { rng, sampleTiles } from '../../../tools/pad-coverage/model-sample.mjs';

const fixture = name => fs.readFileSync(new URL(`./fixtures/pad-26c/${name}`, import.meta.url), 'utf8').split('\n').filter(Boolean);
const [adrHeader, ...adrLines] = fixture('bobaadr.txt');
const read = rowReader(adrHeader);
const rows = adrLines.map(read);
const snd = buildSndIndex(fixture('snd.txt'));
function corpusOf(list = rows) {
  const corpus = new AddressCorpus({ snd });
  for (const row of list) corpus.addRow(row);
  return corpus;
}
const range = (lo, hi) => {
  const row = rows.find(r => r.lhnd.trim() === lo && r.hhnd.trim() === hi);
  assert.ok(row, `fixture row ${lo}..${hi}`);
  return row;
};
const expand = row => expandRange(row.lhnd, row.lhns, row.hhnd, row.hhns);

test('CSV rows: quoted fields, empty quotes, embedded commas and doubled quotes', () => {
  assert.deepEqual(parseCsvLine('"4","","01      "'), ['4', '', '01      ']);
  assert.deepEqual(parseCsvLine('"a, b","say ""hi""",plain'), ['a, b', 'say "hi"', 'plain']);
  assert.deepEqual(parseCsvLine('"x","y"\r'), ['x', 'y']);
  assert.throws(() => read('"1","2"'), /Expected 26 fields/);
  assert.equal(rows.length, 28);
});

test('house numbers in sort format keep the hyphen flag, both parts and the suffix code', () => {
  assert.deepEqual(parseHns('100120055AA'), { hyphen: true, main: 120, post: 55, suffixCode: 'AA', suffix: '', letter: false });
  assert.equal(parseHns('000135000BH').suffix, 'GARAGE');
  assert.equal(parseHns('000002000AH').suffix, '1/2');
  assert.deepEqual([parseHns('100010013MB').suffix, parseHns('100010013MB').letter], ['A', true]);
  assert.equal(parseHns('           '), null);
  assert.equal(parseHns('12345'), null);
  assert.deepEqual(parseHnd('  45-58 GARAGE '), { text: '45-58 GARAGE', prefix: '45', post: '58', postWidth: 2, glue: ' ', suffix: 'GARAGE' });
  assert.equal(parseHnd('350A').suffix, 'A');
});

test('Queens hyphenated numbers expand in the part after the hyphen, keeping zero padding', () => {
  assert.deepEqual(expand(range('120-55', '120-55')), { numbers: ['120-55'], shape: 'single-hyphenated', flags: [] });
  assert.deepEqual(expand(range('52-04', '52-08')).numbers, ['52-04', '52-06', '52-08']);
  // Three-digit parts after the hyphen exist in Queens (63 Street) and are not truncated.
  assert.deepEqual(expand(range('53-141', '53-143')).numbers, ['53-141', '53-143']);
  // Hyphens are not Queens-only: a Bronx condo address keeps its hyphen and letter.
  assert.deepEqual(expand(range('10-01A', '10-01A')).numbers, ['10-01A']);
});

test('a hyphenated range crossing its prefix continues in PAD sort order and is flagged', () => {
  const result = expand(range('158-18', '159-34'));
  assert.ok(result.flags.includes('cross-prefix'));
  assert.equal(result.numbers[0], '158-18');
  assert.ok(result.numbers.includes('158-98') && result.numbers.includes('159-00'));
  assert.equal(result.numbers.at(-1), '159-34');
  assert.equal(result.numbers.length, 41 + 18);
  assert.ok(result.numbers.every(n => Number(n.split('-')[1]) % 2 === 0));
});

test('suffixes: letter ranges enumerate letters, other suffixes are kept on every number', () => {
  assert.deepEqual(expand(range('10-13A', '10-13B')).numbers, ['10-13A', '10-13B']);
  assert.deepEqual(expand(range('3A', '3B')), { numbers: ['3A', '3B'], shape: 'letter-suffix-range', flags: [] });
  assert.deepEqual(expand(range('135 GARAGE', '137 GARAGE')), { numbers: ['135 GARAGE', '137 GARAGE'], shape: 'numeric-range-with-suffix', flags: [] });
  assert.deepEqual(expand(range('2 1/2', '2 1/2')).numbers, ['2 1/2']);
  assert.deepEqual(expand(range('338', '350')).numbers, ['338', '340', '342', '344', '346', '348', '350']);
  assert.deepEqual(expandRange('10-01', '100010001AA', '12', '000012000AA'), { error: 'mixed-hyphenation' });
  assert.deepEqual(expandRange('12', '000012000AA', '10', '000010000AA'), { error: 'descending-range' });
  assert.deepEqual(expandRange('1', '000001000AA', '9999', '009999000AA'), { error: 'range-too-large' });
  assert.deepEqual(expandRange('1A', '000001000MB', '1 REAR', '000001000AC'), { error: 'mixed-suffix-range' });
  // A single address keeps its display text even when its suffix code is not in the lookup table (PAD 26c, Bronx).
  assert.deepEqual(expandRange('  4135 C GAR', '004135000EF', '  4135 C GAR', '004135000EF').numbers, ['4135 C GAR']);
});

test('GeoSearch normalizer model: dehyphenated twins, dropped suffix ranges and filtered types', () => {
  assert.deepEqual(geosearchForms(range('120-55', '120-55')).forms, ['120-55', '12055']);
  assert.deepEqual(geosearchForms(range('52-04', '52-08')).forms, ['52-04', '52-06', '52-08', '5204', '5206', '5208']);
  assert.deepEqual(geosearchForms(range('10-13A', '10-13B')).forms, ['1013A', '1013B', '10-13A', '10-13B']);
  assert.deepEqual(geosearchForms(range('135 GARAGE', '137 GARAGE')), { dropped: 'unclassified-range' });
  assert.deepEqual(geosearchForms(rows.find(r => r.addrtype === 'W')), { dropped: 'filtered-type' });
  assert.equal(geosearchForms(rows.find(r => r.addrtype === 'N')).nonAddressable, true);
  const cross = range('158-18', '159-34');
  assert.deepEqual(geosearchForms(cross).forms.filter(f => f.includes('-')), expand(cross).numbers);
  // PAD 26c Seagirt Avenue (Queens) runs 9-01..16-23: the normalizer re-inserts the hyphen after the low prefix's
  // length, so it predicts "1-001" where PAD means "10-01". The spot check tests whether the live index agrees.
  const seagirt = { ...range('52-04', '52-08'), lhnd: '        9-01', lhns: '100009001AA', hhnd: '       16-23', hhns: '100016023AA' };
  const ours = expand(seagirt).numbers, theirs = geosearchForms(seagirt).forms;
  assert.ok(ours.includes('10-01') && ours.includes('9-99') && ours.at(-1) === '16-23');
  assert.ok(!theirs.includes('10-01') && theirs.includes('1-001') && theirs.includes('9-99'));
});

test('BIN classes: placeholder BINs pass the app regex but are not building identities', () => {
  assert.deepEqual(classifyBin('4052812', '4'), { status: 'valid', appAccepts: true });
  assert.deepEqual(classifyBin('1000000', '1'), { status: 'placeholder', appAccepts: true });
  assert.deepEqual(classifyBin('4052812', '3'), { status: 'borough-mismatch', appAccepts: true });
  assert.deepEqual(classifyBin('1912345', '1'), { status: 'temporary', appAccepts: true });
  assert.deepEqual(classifyBin('6000001', '1'), { status: 'malformed', appAccepts: false });
  assert.deepEqual(classifyBin('', '1'), { status: 'malformed', appAccepts: false });
});

test('address types and Street Name Dictionary records', () => {
  assert.equal(addressType(' ').kind, 'real');
  assert.equal(addressType('V').kind, 'vanity');
  assert.equal(addressType('Q').kind, 'pseudo');
  assert.equal(addressType('U').kind, 'undocumented-U');
  assert.equal(addressType('Z').kind, 'unknown-Z');
  const rec = parseSndLine(fixture('snd.txt').find(l => l.includes('QNS BOULEVARD')));
  assert.deepEqual({ ...rec }, { boro: '4', name: 'QNS BOULEVARD', primary: false, principal: false, sc5: '59990', lgc: '01', b7sc: '45999001' });
  assert.deepEqual(splitLgcs('0301    '), ['03', '01']);
  assert.deepEqual(splitLgcs('        '), []);
  assert.deepEqual(snd.get('11041001'), ['5 AVENUE', 'FIFTH AVENUE']);
});

test('corpus keeps aliases of valid local groups only, vanity addresses and Queens hyphens', () => {
  const corpus = corpusOf();
  const queens = corpus.addresses.get('4|459990|120-55');
  assert.equal(queens.boro, '4');
  assert.deepEqual(queens.bins, ['4052812']);
  assert.deepEqual(corpus.aliases(queens).sort(), ['QNS BOULEVARD', 'QUEENS BOULEVARD']);
  const vanity = corpus.addresses.get('1|110410|1049');
  assert.equal(vanity.kinds, 2);
  assert.deepEqual(corpus.aliases(vanity), ['5 AVENUE', 'FIFTH AVENUE']);   // MUSEUM MILE is LGC 02, not valid here
  assert.ok(corpus.addresses.has('1|110410|350') && corpus.addresses.has('1|110410|350A'));
  assert.deepEqual(corpus.aliases(corpus.addresses.get('1|129690|158-18')).sort(),
    ['RIVERSIDE DRIVE', 'RIVERSIDE DRIVE WEST', 'RSD', 'RSD WEST', 'RVRSIDE DRIVE']);
  assert.ok(corpus.aliases(corpus.addresses.get('2|236420|851')).includes('BRONX WALK OF FAME WAY'));
  assert.equal(corpus.addresses.get('2|257930|10-01A').boro, '2');
});

test('pseudo-addresses, NAPs, NAUBs and blank walls are classified outside the denominator', () => {
  const corpus = corpusOf();
  assert.equal(corpus.pseudo.size, 12);   // 54-02..54-24 even
  assert.ok(![...corpus.addresses.keys()].some(k => k.startsWith('4|405055|54-')));
  assert.equal(corpus.rowCounts['4']['nap-simplex'], 3);
  assert.equal(corpus.rowCounts['4']['blank-wall'], 3);
  assert.equal(corpus.rowCounts['5'].naub, 1);
  assert.equal(corpus.rowCounts['1']['undocumented-U'], 1);
  assert.deepEqual(addressBin(corpus.addresses.get('1|145603|45')), { bin: '1000000', status: 'placeholder', appAccepts: true, bins: [] });
});

test('same street name in two boroughs stays two addresses; one address with two BINs is ambiguous', () => {
  const base = range('2 1/2', '2 1/2');
  const at = (boro, bin) => ({ ...base, boro, scboro: boro, bin, lhnd: '1', hhnd: '1', lhns: '000001000AA', hhns: '000001000AA', sc5: '13610', stname: 'BROADWAY' });
  const corpus = corpusOf([at('1', '1000001'), at('3', '3000001'), at('3', '3000002')]);
  assert.deepEqual([...corpus.addresses.keys()], ['1|113610|1', '3|313610|1']);
  assert.deepEqual(addressBin(corpus.addresses.get('1|113610|1')).status, 'valid');
  assert.deepEqual(addressBin(corpus.addresses.get('3|313610|1')), { status: 'multi-bin', bins: ['3000001', '3000002'], appAccepts: true });
});

test('predicted GeoSearch presence needs an emitted form, a street name and a coordinate', () => {
  const corpus = corpusOf();
  const context = { centroidBins: new Set(['4052812']), lotCentroids: new Set(['1000300001']), billing: new Map() };
  assert.equal(geosearchPrediction(corpus.addresses.get('4|459990|120-55'), context), 'indexed');
  assert.equal(geosearchPrediction(corpus.addresses.get('3|332630|135 GARAGE'), context), 'dropped:unclassified-range');
  assert.equal(geosearchPrediction(corpus.addresses.get('1|115550|2 1/2'), context), 'no-street-name');
  assert.equal(geosearchPrediction(corpus.addresses.get('1|110410|1049'), context), 'no-coordinate');
  const lot = { ...context, lotCentroids: new Set(['1014971001']) };
  assert.equal(geosearchPrediction(corpus.addresses.get('1|110410|1049'), lot), 'indexed-lot-point');
  // A placeholder BIN never supplies a building centroid.
  assert.equal(geosearchPrediction(corpus.addresses.get('1|145603|45'), { ...context, centroidBins: new Set(['1000000']) }), 'no-street-name');
});

test('footprint availability mirrors the app limits', () => {
  assert.deepEqual([0, 1, 2, 49, 50].map(footprintStatus), ['none', 'single', 'multiple', 'multiple', 'too-many']);
});

test('model tile sample is seeded, distinct and limited to tiles in the release grid', () => {
  assert.equal(rng(26)(), rng(26)());
  const centroids = [
    { bin: '1000001', lon: -73.9857, lat: 40.7484 }, { bin: '1000002', lon: -73.9857, lat: 40.7484 },
    { bin: '4000001', lon: -73.8918, lat: 40.7488 }, { bin: '5000001', lon: -80, lat: 40 },
  ];
  const tiles = { '-3_7': {}, '13_7': {} };
  const a = sampleTiles(centroids, tiles, { perBorough: 2, seed: 7 }), b = sampleTiles(centroids, tiles, { perBorough: 2, seed: 7 });
  assert.deepEqual(a, b);
  assert.deepEqual(a['1'].map(p => p.tile), ['-3_7']);
  assert.deepEqual(a['4'].map(p => p.tile), ['13_7']);
  assert.deepEqual(a['5'], []);
});
