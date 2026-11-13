// Deterministic integration coverage; official live address audit is a separate command.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
// Deterministic checks must never call the paid GPT endpoint.
await context.route('**/api/building-summary', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'GPT intentionally disabled in this fixture.' } }) }));
const samples = [
  ['350 5th Avenue, Manhattan', '1015862', -73.9857, 40.7484],
  ['1321 Flatbush Avenue, Brooklyn', '3120364', -73.953841, 40.638989],
  ['120-55 Queens Boulevard, Queens', '4052812', -73.8284, 40.7145],
  ['851 Grand Concourse, Bronx', '2002869', -73.9234, 40.8269],
  ['10 Richmond Terrace, Staten Island', '5000063', -74.0764, 40.6438],
  ['Unverified address fixture, Queens', null, -73.8284, 40.7145],
];
const datasets = ['3h2n-5cm9', '855j-jady', '6bgk-3dad', 'eabe-havv', 'wvxf-dwi5'];
const queries = [], errors = [];
await context.route('https://geosearch.planninglabs.nyc/**', route => {
  const text = new URL(route.request().url()).searchParams.get('text') || '';
  return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ features: samples.filter(s => s[0] === text).map(([label, bin, lon, lat]) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] },
    properties: { label, source: 'nycpad', layer: 'venue', addendum: { pad: { bin, version: 'fixture' } } },
  })) }) });
});
await context.route('https://data.cityofnewyork.us/**', route => {
  queries.push(new URL(route.request().url()));
  return route.fulfill({ contentType: 'application/json', body: '[]' });
});
const page = await context.newPage();
page.on('pageerror', error => errors.push(error.message));
async function search(label) {
  await page.getByRole('combobox', { name: 'Find an NYC building' }).fill(label);
  await page.getByRole('option').filter({ hasText: label }).click();
}
try {
  await page.goto('http://127.0.0.1:5219/?view=records');
  for (const [label, bin] of samples.slice(0, 5)) {
    const before = queries.length;
    await search(label);
    await page.getByRole('button', { name: 'Refresh official records', exact: true }).waitFor();
    assert.ok((await page.locator('#records-result').textContent()).includes(`BIN ${bin}`));
    const current = queries.slice(before).filter(url => datasets.some(dataset => url.pathname.includes(dataset)));
    for (const dataset of datasets) assert.ok(current.some(url => url.pathname.includes(dataset)), `${label}: ${dataset} must load automatically`);
    assert.ok(current.every(url => url.searchParams.get('$where') === `bin='${bin}'`), 'Queries must use the chosen BIN');
    console.log('PASS citywide address automatically loads exact-BIN DOB feeds:', label);
  }
  const beforeRefresh = queries.length;
  await page.getByRole('button', { name: 'Refresh official records', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh official records', exact: true }).waitFor();
  assert.ok(queries.length >= beforeRefresh + datasets.length, 'Refresh must bypass cached records');
  console.log('PASS explicit refresh bypasses cached records');
  const beforeUnverified = queries.length;
  await search(samples[5][0]);
  await page.getByRole('heading', { name: 'Address found', exact: true }).waitFor();
  assert.equal(queries.length, beforeUnverified, 'Missing BIN must never become a records query');
  assert.ok(!(await page.locator('#records-result').textContent()).includes('BIN 5000063'), 'Previous building records cleared');
  assert.equal(new URL(page.url()).searchParams.has('bin'), false);
  console.log('PASS address without BIN remains searchable and clears old records');
  await page.goto('http://127.0.0.1:5219/');
  await page.waitForFunction(() => window.__BUILDING_EXPLORER?.picker.count > 0);
  await search(samples[5][0]);
  await page.getByRole('heading', { name: 'Address found', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__BUILDING_EXPLORER.selected), null);
  console.log('PASS location-only result never selects a neighboring model');
  const beforeCase = queries.length;
  await page.locator('#show-case').click();
  await page.waitForFunction(() => window.__BUILDING_EXPLORER?.selected?.id === 'v0.7.1:2_31:130');
  await page.getByRole('button', { name: 'Refresh official records', exact: true }).waitFor();
  assert.ok((await page.locator('#case-profile').textContent()).includes('98'));
  for (const dataset of datasets) assert.ok(queries.slice(beforeCase).some(url => url.pathname.includes(dataset)));
  console.log('PASS curated case retains dated snapshot and automatically loads current DOB records');
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
