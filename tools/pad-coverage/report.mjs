// Markdown rendering of report.json (audit.mjs) and spot-check.json (spot-check.mjs) into docs/pad-coverage.md.
import { BOROUGHS } from './pad.mjs';

const codes = Object.keys(BOROUGHS);
const n = v => (v || 0).toLocaleString('en-US');
const pct = (a, b) => {
  if (!b) return 'n/a';
  const v = (100 * (a || 0)) / b, digits = (a && v < 0.1) || (a !== b && v > 99.99) ? 3 : 2;
  return `${v.toFixed(digits)}%`;
};
const sum = (table, key) => codes.reduce((s, b) => s + (table[b]?.[key] || 0), 0);

/** A borough-by-row table: columns are the five boroughs and a total. */
function boroughTable(title, rows) {
  const head = `| ${title} | ${codes.map(b => BOROUGHS[b]).join(' | ')} | **NYC** |`;
  const rule = `| --- | ${codes.map(() => '---:').join(' | ')} | ---: |`;
  return [head, rule, ...rows.map(([label, cell, total]) => `| ${label} | ${codes.map(cell).join(' | ')} | **${total}** |`)].join('\n');
}
const countRow = (label, table, key, denominator) => [label,
  b => denominator ? `${n(table[b]?.[key])} (${pct(table[b]?.[key], denominator(b))})` : n(table[b]?.[key]),
  denominator ? `${n(sum(table, key))} (${pct(sum(table, key), codes.reduce((s, b) => s + denominator(b), 0))})` : n(sum(table, key))];

export function renderReport(r, spot) {
  const t = r.tally, addresses = b => t.denominator[b].addresses || 0;
  const rowsOf = kind => b => r.rowCounts[b]?.[kind] || 0;
  const kinds = [...new Set(codes.flatMap(b => Object.keys(r.rowCounts[b] || {})))];
  const kindOrder = ['real', 'vanity', 'pseudo', 'vanity-real-street', 'naub', 'blank-wall', 'vacant-frontage', 'nap-complex',
    'nap-simplex', 'nap-constituent', 'undocumented-U', 'undocumented-T'];
  kinds.sort((a, b) => (kindOrder.indexOf(a) + 1 || 99) - (kindOrder.indexOf(b) + 1 || 99));
  const singleBin = b => (t.bin[b].valid || 0) + (t.bin[b].temporary || 0);
  const out = [];
  out.push(`# NYC address coverage against PAD ${r.pad.version}`, '');
  out.push(`Generated ${r.generatedAt.slice(0, 16).replace('T', ' ')} UTC by \`node tools/pad-coverage/audit.mjs --write-doc\` in ${Math.round(r.elapsedSeconds / 60)} min. ` +
    'All address, BIN and footprint counts below cover the **entire** pinned PAD release; only the model join (section 6) is a sample, and ' +
    'GeoSearch presence (section 3) is a prediction checked by a small live spot check (section 9). None of these numbers is a ' +
    'safety, structural or records-completeness measure.', '');

  const d0 = t.denominator, disc0 = t.discovery, m0 = r.model;
  const indexed = b => (disc0[b].indexed || 0) + (disc0[b]['indexed-lot-point'] || 0);
  const usable = b => (t.bin[b].valid || 0) + (t.bin[b].temporary || 0);
  const failures = b => Object.values(r.failureCounts[b] || {}).reduce((x, y) => x + y, 0);
  out.push('## Summary by borough', '');
  out.push('Measured over the full denominator unless marked. Percentages are of the borough\'s addresses.', '');
  out.push(boroughTable('', [
    ['PAD addresses (denominator)', b => n(d0[b].addresses), n(sum(d0, 'addresses'))],
    ['address discovery: predicted in GeoSearch *(model of index)*', b => pct(indexed(b), d0[b].addresses), pct(codes.reduce((s, b) => s + indexed(b), 0), sum(d0, 'addresses'))],
    ['one valid BIN', b => pct(usable(b), d0[b].addresses), pct(codes.reduce((s, b) => s + usable(b), 0), sum(d0, 'addresses'))],
    ['valid BIN with an official footprint', b => pct(t.footprint[b].single, d0[b].addresses), pct(sum(t.footprint, 'single'), sum(d0, 'addresses'))],
    ...(m0 ? [['footprint joined to one model building *(tile sample)*', b => pct(m0.byBorough[b].matched, m0.byBorough[b].footprints), pct(sum(m0.byBorough, 'matched'), sum(m0.byBorough, 'footprints'))]] : []),
    ['ambiguous: text also in another borough', b => n(t.ambiguity[b].textInOtherBorough), n(sum(t.ambiguity, 'textInOtherBorough'))],
    ['ambiguous: several valid BINs', b => n(t.bin[b]['multi-bin']), n(sum(t.bin, 'multi-bin'))],
    ['placeholder BIN (app treats as verified)', b => n(t.bin[b].placeholder), n(sum(t.bin, 'placeholder'))],
    ['range rows that failed to expand', b => n(failures(b)), n(codes.reduce((s, b) => s + failures(b), 0))],
  ]), '');
  const pseudoTotal = codes.reduce((s, b) => s + r.pseudo[b], 0);
  const spotPseudo = spot?.results.filter(x => x.stratum.startsWith('pseudo')) || [];
  out.push('## Findings', '');
  out.push(`- **Placeholder BINs reach the app as verified identities.** PAD stores an empty BIN as the borough digit plus \`000000\`. ` +
    `${n(sum(t.bin, 'placeholder'))} denominator addresses and all ${n(pseudoTotal)} pseudo-addresses carry one, GeoSearch indexes them, and ` +
    'the app\'s `/^[1-5]\\d{6}$/` check accepts them, so `parseSearchResults` labels them `verified-bin` and the app would request records and ' +
    `footprints for BIN \`x000000\` (${n(r.placeholderFootprintRows)} rows of the footprint dataset carry such BINs). ${spotPseudo.length ? `All ${spotPseudo.length} pseudo-address spot checks came back as \`verified-bin:x000000\`. ` : ''}` +
    'These should take the location-only path; this audit does not change the app.');
  out.push('- **Queens ranges whose hyphen prefix changes length are probably missing from search.** GeoSearch\'s normalizer re-inserts the ' +
    `hyphen after the low prefix's length, so a range such as 9-01..16-23 Seagirt Boulevard emits "1-001" instead of "10-01" ` +
    `(${n(sum(disc0, 'not-emitted'))} addresses${spot ? `; spot-checked: ${spot.results.filter(x => x.prediction === 'not-emitted').map(x => `${x.query} ${x.expectedBinFound ? 'found' : 'absent'}`).join(', ') || 'none'}` : ''}).`);
  if (!sum(t.distinctBins, 'multiple') && !sum(t.distinctBins, 'too-many')) out.push('- **No BIN used by an address has more than one footprint row** ' +
    'in the current footprint dataset, so the app\'s multi-footprint branch is not exercised by current data.');
  out.push(`- **${n(sum(t.footprint, 'none'))} addresses (${n(sum(t.distinctBins, 'none'))} BINs) have a valid BIN but no official footprint**; the app ` +
    'keeps records available without placing a model building.', '');
  out.push('## Denominator', '');
  out.push(`An **address** is a distinct (borough, five-digit street code, display house number) built from PAD ${r.pad.version} ` +
    '`bobaadr.txt` rows of type blank (real address range) or `V` (vanity address), after expanding each range into the house ' +
    'numbers of its parity. House numbers keep Queens-style hyphens, zero padding after the hyphen, and suffixes (`A`, `1/2`, ' +
    '`GARAGE`, `REAR`, ...). The borough is the tax lot\'s PAD borough, so the same text on same-named streets in two boroughs ' +
    'is two addresses. Every Street Name Dictionary name in the row\'s valid local group codes is kept as an alias of that ' +
    'address (aliases are not extra addresses). Pseudo-addresses (`Q`), non-addressable place names (`G`/`N`/`X`), unnamed ' +
    'buildings (`B`), blank walls (`W`), vacant frontages (`F`), vanity street pointers (`R`) and the undocumented `U`/`T` rows ' +
    'are counted in section 1 and excluded from the denominator. Unit numbers and mailing-only addresses are not in PAD and are ' +
    'not covered.', '');

  out.push('## Sources', '');
  out.push('| Source | Pin | Details |', '| --- | --- | --- |');
  out.push(`| PAD ${r.pad.version} (NYC Planning, Bytes of the Big Apple) | SHA-256 \`${r.pad.sha256}\` | [${r.pad.url.split('/').pop()}](${r.pad.url}), ${n(r.pad.bytes)} bytes, ${n(r.pad.adrRows)} ADR rows |`);
  out.push(`| GeoSearch PAD normalizer (rules modelled in section 3) | commit \`${r.geosearchNormalizer.commit.slice(0, 12)}\` | ${r.geosearchNormalizer.repo} (26c) |`);
  for (const [name, m] of Object.entries(r.openData)) {
    out.push(`| NYC Open Data \`${m.dataset}\` (${name}) | SHA-256 \`${m.sha256.slice(0, 16)}…\` of saved export | ${n(m.rows)} rows of \`${m.select}\`${m.where ? ` where \`${m.where}\`` : ''}; retrieved ${m.retrievedAt.slice(0, 16)}Z; dataset rows updated ${String(m.rowsUpdatedAt).slice(0, 10)} |`);
  }
  if (r.model) out.push(`| Valdrada ${r.model.release} model tiles | release SHA-256 per tile | ${r.model.tiles.needed} tiles in the 3×3 neighbourhoods of the sample (${r.model.tiles.downloadedForAudit} downloaded for this audit, about ${(r.model.tiles.downloadedForAuditBytes / 1e6).toFixed(0)} MB; the rest were already local) |`);
  out.push('', 'Open Data exports are live datasets, so they are pinned by retrieval time and file hash rather than an upstream version.', '');

  out.push(`## 1. PAD ${r.pad.version} address-directory rows by type`, '');
  out.push(boroughTable('ADR rows', kinds.map(kind => [kind, b => n(rowsOf(kind)(b)), n(codes.reduce((s, b) => s + rowsOf(kind)(b), 0))])), '');

  out.push('## 2. Address denominator', '');
  const d = t.denominator;
  out.push(boroughTable('Addresses', [
    ['**Addresses (denominator)**', b => `**${n(d[b].addresses)}**`, n(sum(d, 'addresses'))],
    countRow('from expanded ranges', d, 'fromRanges', addresses),
    countRow('hyphenated house number', d, 'hyphenated', addresses),
    countRow('house-number suffix', d, 'suffixed', addresses),
    countRow('vanity only', d, 'vanityOnly', addresses),
    countRow('real and vanity', d, 'realAndVanity', addresses),
    countRow('in a range crossing its hyphen prefix', d, 'crossPrefix', addresses),
    countRow('with street-name aliases', d, 'withAliases', addresses),
    ['street-name forms (address × alias)', b => n(d[b].nameForms), n(sum(d, 'nameForms'))],
    countRow('same key also a pseudo-address', d, 'alsoPseudo', addresses),
    ['pseudo-addresses (excluded)', b => n(r.pseudo[b]), n(codes.reduce((s, b) => s + r.pseudo[b], 0))],
  ]), '');
  const failTotal = codes.reduce((s, b) => s + Object.values(r.failureCounts[b] || {}).reduce((x, y) => x + y, 0), 0);
  out.push(`Range rows that could not be expanded: **${n(failTotal)}**${failTotal ? ` (${codes.map(b => Object.entries(r.failureCounts[b] || {}).map(([k, v]) => `${BOROUGHS[b]} ${k}: ${v}`).join(', ')).filter(Boolean).join('; ')})` : ''}.`, '');

  out.push('## 3. Address discovery (predicted GeoSearch presence)', '');
  out.push('The app searches NYC GeoSearch, which indexes PAD through NYC Planning\'s normalizer. This audit reproduces that ' +
    'normalizer\'s row filters, range classification, street-name join and coordinate requirement offline. It is a **model of an ' +
    'external pipeline**, using today\'s footprint-centroid and PLUTO exports in place of the ones GeoSearch used at build time, ' +
    'so these are predictions, not measurements of the live index.', '');
  const disc = t.discovery;
  const discKeys = [...new Set(codes.flatMap(b => Object.keys(disc[b])))].sort((a, b) => sum(disc, b) - sum(disc, a));
  const discLabel = { indexed: 'predicted indexed (building centroid)', 'indexed-lot-point': 'predicted indexed (tax-lot centroid only)',
    'no-coordinate': 'predicted absent: no BIN or lot centroid', 'no-street-name': 'predicted absent: no street name for its local groups',
    'dropped:unclassified-range': 'predicted absent: range type the normalizer skips (e.g. GARAGE/REAR ranges)',
    'not-emitted': 'predicted absent: house-number form not emitted' };
  out.push(boroughTable('Addresses', discKeys.map(k => countRow(discLabel[k] || k, disc, k, addresses))), '');

  out.push('## 4. Building identification numbers', '');
  const binLabel = { valid: 'one valid BIN', temporary: 'one temporary BIN (second digit 9)', 'multi-bin': 'ambiguous: several distinct valid BINs',
    placeholder: 'placeholder BIN (borough + 000000)', 'borough-mismatch': 'BIN borough differs from address borough', malformed: 'malformed BIN' };
  const binKeys = ['valid', 'temporary', 'multi-bin', 'placeholder', 'borough-mismatch', 'malformed'].filter(k => sum(t.bin, k));
  out.push(boroughTable('Addresses', [...binKeys.map(k => countRow(binLabel[k], t.bin, k, addresses)),
    countRow('unusable BIN that the app\'s `/^[1-5]\\d{6}$/` check still accepts', t.bin, 'appAcceptsUnusable', addresses)]), '');

  out.push('## 5. Official building footprints', '');
  out.push(`Addresses with one usable BIN, checked against the app's footprint dataset (\`${r.openData.footprints.dataset}\`). The app ` +
    'rejects a BIN with 50 or more footprint rows and, for 2–49 rows, places the building only if the GeoSearch point lies in exactly one.', '');
  const fp = t.footprint;
  out.push(boroughTable('Addresses with one usable BIN', [
    ['addresses', b => n(singleBin(b)), n(codes.reduce((s, b) => s + singleBin(b), 0))],
    countRow('BIN has exactly one footprint', fp, 'single', singleBin),
    countRow('BIN has 2–49 footprints', fp, 'multiple', singleBin),
    countRow('BIN has ≥ 50 footprints (app rejects)', fp, 'too-many', singleBin),
    countRow('BIN has no footprint', fp, 'none', singleBin),
  ]), '');
  const db = t.distinctBins, bins = b => db[b].bins || 0;
  out.push(boroughTable('Distinct BINs used by addresses', [
    ['distinct BINs', b => n(db[b].bins), n(sum(db, 'bins'))],
    countRow('with exactly one footprint', db, 'single', bins),
    countRow('with 2–49 footprints', db, 'multiple', bins),
    countRow('with ≥ 50 footprints', db, 'too-many', bins),
    countRow('without a footprint', db, 'none', bins),
  ]), '');

  if (r.model) {
    const m = r.model, mb = m.byBorough, fps = b => mb[b].footprints || 0;
    out.push('## 6. Official footprint → 3D model join (sample)', '');
    out.push(`**Sample, not a census.** Seed ${m.seed}: for each borough, ${m.perBorough} model tiles (512 m) were drawn by picking random ` +
      'footprint centroids of that borough, so busier tiles are likelier. Every official footprint whose interior point lies in a drawn ' +
      'tile was joined with the app\'s `matchModelBuilding` (≥ 90 % coverage of both polygons and IoU ≥ 0.82) against all model ' +
      'buildings in the 3×3 surrounding tiles. Rows are grouped by the footprint BIN\'s borough. Because tiles are clusters, these ' +
      'rates are not precise citywide estimates; the per-tile spread is in `output/pad-coverage/report.json`.', '');
    out.push(`Tiles drawn: ${codes.map(b => `${BOROUGHS[b]} ${(m.tilesPerStratum[b] || []).map(k => `\`${k}\``).join(', ')}`).join('; ')}.`, '');
    const mk = [...new Set(codes.flatMap(b => Object.keys(mb[b])))].filter(k => k !== 'footprints').sort((a, b) => sum(mb, b) - sum(mb, a));
    const ml = { matched: 'matched one model building', none: 'no qualifying model building', ambiguous: 'several model buildings qualify',
      'invalid-geometry': 'official geometry rejected by the app', 'invalid-bin': 'placeholder or invalid BIN' };
    out.push(boroughTable('Official footprint rows', [['footprints evaluated', b => n(mb[b].footprints), n(sum(mb, 'footprints'))],
      ...mk.map(k => countRow(k.startsWith('multi-row:') ? `BIN with several footprint rows: ${ml[k.slice(10)] || k.slice(10)}` : (ml[k] || k), mb, k, fps))]), '');
    const al = m.addressLevel, aa = b => al[b].addresses || 0;
    out.push(boroughTable('PAD addresses on those single-footprint BINs', [['addresses', b => n(al[b].addresses), n(sum(al, 'addresses'))],
      ...['matched', 'none', 'ambiguous', 'invalid-geometry'].filter(k => sum(al, k)).map(k => countRow(ml[k], al, k, aa))]), '');
    if (m.scores.length) {
      const q = p => m.scores[Math.min(m.scores.length - 1, Math.floor(p * m.scores.length))].toFixed(4);
      out.push(`Matched IoU: minimum ${m.scores[0].toFixed(4)}, 5th percentile ${q(0.05)}, median ${q(0.5)}.`, '');
    }
  }

  out.push('## 7. Ambiguity', '');
  out.push(boroughTable('Addresses', [
    countRow('same house number + preferred street name exists in another borough', t.ambiguity, 'textInOtherBorough', addresses),
    countRow('same text on two different street codes in one borough', t.ambiguity, 'textOnTwoStreetsInBorough', addresses),
    countRow('several distinct valid BINs', t.bin, 'multi-bin', addresses),
  ]), '');
  out.push('Text shared across boroughs is resolved only by including the borough (or a ZIP) or by an explicit user choice; the app ' +
    'shows every result and does not bias toward a borough.', '');

  out.push('## 8. What the explorer can do with each address', '');
  out.push('Assuming search returns the address, its identity and footprint determine the path the app takes. The model step is ' +
    'estimated in section 6 only.', '');
  const o = t.outcome;
  const ol = { 'records-and-footprint': 'records by BIN + one footprint to place in the model', 'records-footprint-by-address-point': 'records by BIN; footprint chosen by address point (2–49 rows)',
    'records-only': 'records by BIN only (no usable footprint)', 'choose-between-bins': 'user must choose between BINs',
    'location-only': 'location only (no usable BIN)', 'unusable-bin-accepted-by-app': 'placeholder/mismatched BIN that the app would treat as verified' };
  out.push(boroughTable('Addresses', Object.keys(ol).filter(k => sum(o, k)).map(k => countRow(ol[k], o, k, addresses))), '');

  out.push('## 9. Live spot check', '');
  if (spot) {
    const rows = spot.results;
    const found = rows.filter(x => x.expectedBinFound).length, errors = rows.filter(x => x.error).length;
    out.push(`${rows.length} sequential GeoSearch queries on ${spot.checkedAt.slice(0, 10)} (one every 1.5 s; seed ${spot.seed}), drawn from the ` +
      'offline corpus by stratum. A hit needs a result with the same house number in the same borough carrying an expected BIN. ' +
      'This checks the pipeline; it does not estimate coverage.', '');
    out.push('"App identity" is how the app\'s `parseSearchResults` labels the results with that house number in that borough ' +
      '(results on other streets with the same number are included; they are not hits).', '');
    out.push('| Borough | Stratum | Query | Prediction | Result | App identity |', '| --- | --- | --- | --- | --- | --- |');
    for (const x of rows) {
      const result = x.error ? `error: ${x.error}` : x.expectedBinFound ? 'found, expected BIN' : 'absent';
      const ids = x.appIdentity || [];
      out.push(`| ${x.borough} | ${x.stratum} | ${x.query.replace(/\|/g, '/')} | ${x.prediction} | ${result} | ${ids.slice(0, 3).join(', ') || '–'}${ids.length > 3 ? ` (+${ids.length - 3} more)` : ''} |`);
    }
    const present = rows.filter(x => x.prediction.startsWith('indexed')), absent = rows.filter(x => !x.prediction.startsWith('indexed') && x.prediction !== 'pseudo');
    const pseudoRows = rows.filter(x => x.prediction === 'pseudo');
    out.push('', `Predicted present and found with the expected BIN: **${present.filter(x => x.expectedBinFound).length}/${present.length}**. ` +
      `Predicted absent and not found: **${absent.filter(x => !x.expectedBinFound && !x.error).length}/${absent.length}**. ` +
      `Pseudo-addresses found with their placeholder BIN: **${pseudoRows.filter(x => x.expectedBinFound).length}/${pseudoRows.length}**. ` +
      `All hits: ${found}/${rows.length}; service errors: ${errors}. Every response reported PAD version ${[...new Set(rows.flatMap(x => x.padVersions || []))].join(', ')}.`, '');
  } else out.push('Not run for this report. Run `node tools/pad-coverage/spot-check.mjs` before `audit.mjs --write-doc`.', '');

  out.push('## Limits', '');
  out.push('- Address presence in the live GeoSearch index is predicted (section 3), not enumerated; only the spot check touches the service.',
    '- Footprint and centroid exports are today\'s datasets; the PAD release is from July 2026, so recent construction or demolition can disagree with either.',
    '- The model join is a seeded cluster sample of tiles and joins footprints to a pinned historical model; it says nothing about current physical condition.',
    '- Records retrieval per BIN was not measured: it needs one live query set per building and is out of scope for an offline audit.',
    '- PAD ranges are expanded by parity per the PAD guide; a range can include numbers that were never posted on a building.',
    '- Rows of undocumented types `U` and `T` are labelled from what they contain, not from an official definition.', '');
  out.push('## Rerun', '', '```sh', 'node tools/pad-coverage/audit.mjs            # downloads once into .cache/address-coverage, then offline',
    'node tools/pad-coverage/spot-check.mjs       # ~50 live GeoSearch queries, 1.5 s apart', 'node tools/pad-coverage/audit.mjs --write-doc  # regenerate this page',
    '```', '', 'Options: `--skip-model`, `--tiles-per-borough=8`, `--seed=26`, `--refresh-open-data`. To audit a newer PAD release, update `PAD` in `tools/pad-coverage/sources.mjs` (URL, size, SHA-256) and the GeoSearch normalizer commit.', '');
  return out.join('\n');
}
