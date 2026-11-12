// Live, opt-in smoke audit. This is not a census or proof of complete NYC coverage.
// node tools/address-coverage.mjs
import fs from 'node:fs/promises';
import { searchAddresses } from '../client/src/explorer/nyc-api.js';

// Expected identities observed in official NYC GeoSearch/PAD 26c on 2026-11-12.
const samples = [
  ['Manhattan', '350 5th Avenue Manhattan', '1015862', 'numbered avenue'],
  ['Manhattan', '1049 Fifth Avenue Manhattan', '1046842', 'vanity address'],
  ['Brooklyn', '1321 Flatbush Avenue Brooklyn', '3120364', 'curated collapse case'],
  ['Brooklyn', '209 Joralemon Street Brooklyn', '3000256', 'multiple addresses for one building'],
  ['Queens', '120-55 Queens Boulevard Queens', '4052812', 'hyphenated house number'],
  ['Queens', '37-30 73rd Street Queens', '4029772', 'hyphenated house number and numbered street'],
  ['Bronx', '851 Grand Concourse Bronx', '2002869', 'street aliases'],
  ['Bronx', '660 West 237th Street Bronx', '2085870', 'directional street'],
  ['Staten Island', '10 Richmond Terrace Staten Island', '5000063', 'north shore'],
  ['Staten Island', '7455 Hylan Boulevard Staten Island', '5087656', 'south shore'],
];
const results = [];
// Sequential to avoid stressing the public service. Application timeout and error handling apply.
for (const [borough, query, expectedBin, category] of samples) {
  try {
    const matches = await searchAddresses(query);
    const match = matches.find(result => result.bin === expectedBin);
    results.push({ borough, query, expectedBin, category, passed: !!match, match: match || null,
      returnedBins: [...new Set(matches.map(result => result.bin))] });
  } catch (error) {
    results.push({ borough, query, expectedBin, category, passed: false, error: error.message });
  }
  console.log(`${results.at(-1).passed ? 'PASS' : 'FAIL'} ${borough}: ${query}`);
}
const report = {
  checkedAt: new Date().toISOString(), type: 'representative live smoke audit, not exhaustive',
  source: 'https://geosearch.planninglabs.nyc/', expectedIdentitySnapshot: '2026-11-12 / PAD 26c',
  total: results.length, passed: results.filter(result => result.passed).length, results,
};
await fs.mkdir('output/playwright', { recursive: true });
await fs.writeFile('output/playwright/address-coverage.json', JSON.stringify(report, null, 2) + '\n');
console.log(`${report.passed}/${report.total} representative addresses found. This does not establish every-address coverage.`);
if (report.passed !== report.total) process.exitCode = 1;
