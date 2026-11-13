// Browser integration checks use synthetic, BIN-scoped agency fixtures.
// Start npm run dev, then: node tools/rating-browser.mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const base = process.env.EXPLORER_URL || 'http://127.0.0.1:5219/';
const output = 'output/playwright/rating';
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
// Deterministic checks must never call the paid GPT endpoint.
await context.route('**/api/building-summary', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'GPT intentionally disabled in this fixture.' } }) }));
const results = [], errors = [];
let permitMode = false;
const label = bin => `${bin} Fixture Street, Manhattan`;
const specs = {
  '3h2n-5cm9': { key: 'dob', status: 'violation_category', id: 'isn_dob_bis_viol', date: 'issue_date', description: 'description' },
  '855j-jady': { key: 'dobNow', status: 'violation_status', id: 'violation_number', date: 'violation_issue_date', description: 'violation_remarks' },
  '6bgk-3dad': { key: 'ecb', status: 'ecb_violation_status', id: 'ecb_violation_number', date: 'issue_date', description: 'violation_description', severity: 'severity' },
  'wvxf-dwi5': { key: 'hpd', status: 'violationstatus', id: 'violationid', date: 'inspectiondate', description: 'novdescription', severity: 'class' },
  'eabe-havv': { key: 'complaints', status: 'status', id: 'complaint_number', date: 'date_entered', description: 'complaint_category' },
};
const scenario = (bin, key) => {
  if (bin === '1000001' && key === 'hpd') return { status: 'Open', severity: 'B', count: 98 };
  if (bin === '1000002' && key === 'ecb') return { status: 'ACTIVE', severity: '1', count: 1 };
  if (bin === '1000003' && key === 'ecb') return { status: 'ACTIVE', severity: '2', count: 1 };
  if (bin === '1000004' && key === 'dob') return { status: 'V-DOB VIOLATION - ACTIVE', count: 1 };
  if (bin === '1000007' && key === 'dob') return { status: 'STATUS NOT RECOGNIZED', count: 1 };
  if (bin === '1000008' && key === 'ecb') return { status: 'RESOLVE', severity: '1', count: 1 };
  if (bin === '1000009' && ['dob', 'dobNow'].includes(key)) return { status: key === 'dob' ? 'V-DOB VIOLATION - ACTIVE' : 'Active', count: 2 };
  return null;
};
await context.route('https://geosearch.planninglabs.nyc/**', route => {
  const text = new URL(route.request().url()).searchParams.get('text') || '';
  const bin = text.match(/[1-5]\d{6}/)?.[0];
  const features = bin ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-73.98, 40.75] }, properties: {
    label: label(bin), source: 'nycpad', layer: 'venue', addendum: { pad: { bin, version: 'fixture' } },
  } }] : [];
  return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ features }) });
});
await context.route('https://data.cityofnewyork.us/**', route => {
  const url = new URL(route.request().url());
  const bin = (url.searchParams.get('$where') || '').match(/bin\s*=\s*'?([1-5]\d{6})/)?.[1];
  if (permitMode && url.pathname.includes('rbx6-tga4')) {
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{
      bin: '2000002', house_no: '20', street_name: 'NEARBY FIXTURE STREET', work_type: 'Foundation',
      permit_status: 'Permit Issued', issued_date: '2026-09-09T00:00:00.000', expired_date: '2027-11-12T00:00:00.000',
      latitude: '40.7502', longitude: '-73.98', work_permit: 'NEARBY-FIXTURE-1',
    }]) });
  }
  const spec = Object.entries(specs).find(([id]) => url.pathname.includes(id))?.[1];
  if (spec && (bin === '3120364' || bin === '1000006' && spec.key === 'dobNow')) {
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Deliberate source failure' }) });
  }
  const s = spec && scenario(bin, spec.key);
  let rows = [];
  if (s) {
    const common = { [spec.status]: s.status, ...(spec.severity ? { [spec.severity]: s.severity } : {}) };
    rows = url.searchParams.has('$group') ? [{ ...common, count: String(s.count) }]
      : [{ ...common, bin, [spec.id]: `fixture-${bin}-${spec.key}`, [spec.date]: '2026-11-01', [spec.description]: 'Synthetic browser test record, not an actual finding' }];
  }
  return route.fulfill({ contentType: 'application/json', body: JSON.stringify(rows) });
});
const page = await context.newPage();
page.setDefaultTimeout(15000);
page.on('pageerror', error => errors.push(error.message));
async function check(name, action) {
  try { await action(); results.push({ name, pass: true }); console.log('PASS', name); }
  catch (error) { results.push({ name, pass: false, message: error.message }); await page.screenshot({ path: `${output}/failure.png` }); throw error; }
}
async function open(bin, expected) {
  await page.goto(`${base}?view=records`);
  await page.getByRole('combobox', { name: 'Find an NYC building' }).fill(label(bin));
  await page.getByRole('option', { name: label(bin), exact: true }).click();
  await page.getByRole('button', { name: 'Refresh official records', exact: true }).waitFor();
  const rating = page.locator('#records-result .review-rating');
  await rating.waitFor();
  if (expected) await page.waitForFunction(code => document.querySelector('#records-result .review-rating')?.dataset.rating === code, expected);
  return rating;
}
try {
  await check('the rating legend has exactly six records-review levels', async () => {
    const rating = await open('1000005', 'A');
    assert.equal(await rating.locator('.rating-legend li').count(), 6);
    assert.match(await rating.textContent(), /not.*(?:structural|safety)|not.*assessment/i);
  });
  await check('98 open housing records alone cannot produce D or E', async () => {
    const rating = await open('1000001');
    assert.ok(!['D', 'E'].includes(await rating.getAttribute('data-rating')));
    assert.doesNotMatch(await rating.locator('.rating-reasons').textContent(), /collapse/i);
  });
  await check('active Class 1 creates D and active Class 2 creates C', async () => {
    await open('1000002', 'D'); await open('1000003', 'C');
  });
  await check('ordinary active records remain B even when BIS and NOW overlap', async () => {
    await open('1000004', 'B'); await open('1000009', 'B');
  });
  await check('a failed source and an unknown published status cannot produce A', async () => {
    await open('1000006', 'U'); await open('1000007', 'U');
  });
  await check('resolved Class 1 does not inherit an active red flag', async () => {
    const rating = await open('1000008');
    assert.ok(!['C', 'D', 'E'].includes(await rating.getAttribute('data-rating')));
  });
  await check('Flatbush historical D remains explicitly retrospective when current sources fail', async () => {
    const rating = await open('3120364', 'D');
    assert.match(await rating.textContent(), /historical|retrospective/i);
    assert.match(await rating.locator('.rating-caveats').textContent(), /fail|unavailable|missing|partial/i);
    await page.screenshot({ path: `${output}/flatbush-retrospective.png` });
  });
  await check('switching from Flatbush clears its D and history from another building', async () => {
    const input = page.getByRole('combobox', { name: 'Find an NYC building' });
    await input.fill(label('1000005'));
    await page.getByRole('option', { name: label('1000005'), exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#records-result .review-rating')?.dataset.rating === 'A');
    const text = await page.locator('#records-result .review-rating .rating-reasons').textContent();
    assert.doesNotMatch(text, /Flatbush|November 11|historical collapse/i);
    assert.equal(await page.locator('#records-result .review-rating .rating-history').count(), 0);
  });
  await check('nearby issued permit is separate context and produces at most Monitor', async () => {
    permitMode = true;
    await open('1000010', 'B');
    const nearby = page.locator('#records-result .nearby-work');
    assert.match(await nearby.textContent(), /2000002/);
    assert.match(await nearby.textContent(), /do not prove active work|does not prove active work/i);
    assert.match(await nearby.textContent(), /shared wall|shared.*boundary/i);
    assert.match(await nearby.textContent(), /NEARBY FIXTURE STREET/);
    permitMode = false;
  });
  await check('map Flatbush case uses the same D records-review rating', async () => {
    await page.goto(base);
    await page.waitForFunction(() => window.__BUILDING_EXPLORER?.picker.count > 0);
    await page.locator('#show-case').click();
    await page.waitForFunction(() => window.__BUILDING_EXPLORER?.selected?.id === 'v0.7.1:2_31:130');
    const rating = page.locator('#review-rating.review-rating');
    await page.waitForFunction(() => document.querySelector('#review-rating.review-rating')?.dataset.rating === 'D');
    assert.match(await rating.textContent(), /historical|retrospective/i);
    assert.ok((await page.locator('#case-profile').textContent()).includes('98'));
    await page.screenshot({ path: `${output}/flatbush-map.png` });
  });
  assert.deepEqual(errors, []);
} finally {
  await fs.writeFile(`${output}/results.json`, JSON.stringify({ results, pageErrors: errors }, null, 2));
  await browser.close();
}
