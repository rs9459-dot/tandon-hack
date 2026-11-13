// Deterministic browser verification. Agency data below is synthetic, not actual findings.
// Start the local client, then EXPLORER_URL=http://127.0.0.1:5219/ node tools/building-review-browser.mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const base = process.env.EXPLORER_URL || 'http://127.0.0.1:5219/';
const output = 'output/playwright/building-review';
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const results = [], errors = [], requests = [];
await context.route('**/api/building-summary', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'Mocked local-only test' } }) }));
let failOlderPage = false, blockOldPage = false, releaseOldPage = null;
const specs = {
  '3h2n-5cm9': { key: 'dob', status: 'violation_category', id: 'isn_dob_bis_viol', date: 'issue_date', description: 'description' },
  '855j-jady': { key: 'dobNow', status: 'violation_status', id: 'violation_number', date: 'violation_issue_date', description: 'violation_remarks' },
  '6bgk-3dad': { key: 'ecb', status: 'ecb_violation_status', id: 'ecb_violation_number', date: 'issue_date', description: 'violation_description', severity: 'severity' },
  'wvxf-dwi5': { key: 'hpd', status: 'violationstatus', id: 'violationid', date: 'inspectiondate', description: 'novdescription', severity: 'class' },
  'eabe-havv': { key: 'complaints', status: 'status', id: 'complaint_number', date: 'date_entered', description: 'complaint_category' },
};
function fixture(bin, spec) {
  if (bin === '1000102') return [];
  if (spec.key === 'dob') return Array.from({ length: 22 }, (_, i) => ({
    bin, isn_dob_bis_viol: `${bin}-dob-${i}`, violation_number: `TEST-${i}`,
    issue_date: '20261101', violation_category: i < 20 ? 'V*-DOB VIOLATION - RESOLVED' : 'V-DOB VIOLATION - ACTIVE',
    description: i < 20 ? 'FAILURE TO FILE BENCHMARKING REPORT OF ENERGY USE' : i === 20 ? 'LOOSE FACADE MASONRY REQUIRES REPAIR' : '<img src=x onerror="window.recordInjected=true"> TEST RECORD',
    violation_type: i < 20 ? 'BENCHMARKING' : 'FACADE',
  }));
  if (spec.key === 'ecb') return [{ bin, ecb_violation_number: `${bin}-ECB`, issue_date: '20261101', ecb_violation_status: 'RESOLVE', severity: '1', violation_description: 'FAILURE TO MAINTAIN EXTERIOR WALL', certification_status: 'CERTIFICATE ACCEPTED', hearing_status: 'DEFAULT' }];
  if (spec.key === 'dobNow') return [{ bin, violation_number: `${bin}-NOW`, violation_issue_date: '2026-11-01T00:00:00.000', violation_status: 'Active', violation_type: 'FTC-VT-PER-CO', device_type: 'Elevators', violation_remarks: 'Violation Issued-Failure To File 2025 Periodic Inspection Affirmation of Correction' }];
  if (spec.key === 'complaints') return [{ bin, complaint_number: `${bin}-COMPLAINT`, date_entered: '11/01/2026', status: 'CLOSED', complaint_category: '30', disposition_code: 'I2', disposition_date: '11/03/2026' }];
  return [];
}
function grouped(rows, spec) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row[spec.status]}:${spec.severity ? row[spec.severity] : ''}`;
    if (!groups.has(key)) groups.set(key, { [spec.status]: row[spec.status], ...(spec.severity ? { [spec.severity]: row[spec.severity] } : {}), count: 0 });
    groups.get(key).count++;
  }
  return [...groups.values()].map(row => ({ ...row, count: String(row.count) }));
}
await context.route('https://data.cityofnewyork.us/**', async route => {
  const url = new URL(route.request().url());
  const spec = Object.entries(specs).find(([id]) => url.pathname.includes(id))?.[1];
  if (!spec) return route.fulfill({ contentType: 'application/json', body: '[]' });
  const bin = (url.searchParams.get('$where') || '').match(/bin\s*=\s*'?([1-5]\d{6})/)?.[1];
  const offset = Number(url.searchParams.get('$offset') || 0), isGroup = url.searchParams.has('$group');
  requests.push({ bin, key: spec.key, offset, isGroup, limit: Number(url.searchParams.get('$limit') || 20) });
  if (spec.key === 'dob' && offset > 0) {
    if (blockOldPage && bin === '1000103') await new Promise(resolve => { releaseOldPage = resolve; });
    if (failOlderPage) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Deliberate older-page outage"}' });
  }
  const all = fixture(bin, spec);
  const rows = isGroup ? grouped(all, spec) : all.slice(offset, offset + Number(url.searchParams.get('$limit') || 20));
  await route.fulfill({ contentType: 'application/json', body: JSON.stringify(rows) }).catch(() => {}); // An old identity request may be aborted.
});
const page = await context.newPage();
page.setDefaultTimeout(20000);
page.on('pageerror', error => errors.push(error.message));
const review = () => page.locator('#records-result .building-review');
async function finish(status = 'complete') {
  await page.waitForFunction(expected => document.querySelector('#records-result .building-review')?.dataset.status === expected, status);
}
async function open(bin) { await page.goto(`${base}?view=records&bin=${bin}`); await review().waitFor(); }
async function check(name, fn) {
  try { await fn(); results.push({ name, pass: true }); console.log('PASS', name); }
  catch (error) { results.push({ name, pass: false, message: error.message }); await page.screenshot({ path: `${output}/failure.png`, fullPage: true }); throw error; }
}
try {
  await check('selection automatically scans older pages without pressing a review button', async () => {
    await open('1000101'); await finish();
    assert.ok(requests.some(row => row.bin === '1000101' && row.key === 'dob' && row.offset === 20));
    assert.match(await review().textContent(), /façade|facade|masonry|exterior/i);
    assert.match(await review().textContent(), /22/);
    assert.ok(await review().evaluate(el => el.compareDocumentPosition(document.querySelector('.problem-flags')) & Node.DOCUMENT_POSITION_FOLLOWING || !document.querySelector('.problem-flags')));
  });
  await check('active and resolved source counts remain separate and closed does not mean repaired', async () => {
    const text = await review().textContent();
    assert.match(text, /DOB BIS/); assert.match(text, /DOB NOW/);
    assert.match(text, /active|open/i); assert.match(text, /resolved|closed/i);
    const legacy = await review().locator('[data-source=dob]').textContent();
    assert.match(legacy, /20 resolved\/closed/);
    assert.match(legacy, /2 active\/open/);
    assert.match(legacy, /22 of 22/);
    assert.doesNotMatch(text, /25 (?:unique )?(?:violations|incidents|issues)/i);
    assert.match(await page.locator('#records-result').textContent(), /closure.*does not|closed.*not.*(?:repair|fix)|not.*(?:repair|fix).*closed/i);
  });
  await check('agency text stays text and does not execute markup', async () => {
    assert.equal(await review().locator('img').count(), 0);
    assert.equal(await page.evaluate(() => window.recordInjected), undefined);
    await page.screenshot({ path: `${output}/complete-review.png`, fullPage: true });
    await review().screenshot({ path: `${output}/desktop-summary.png` });
  });
  await check('manual older-record loading preserves the completed automatic summary without rescanning', async () => {
    await finish();
    const beforeSummary = await review().textContent();
    const automaticPages = () => requests.filter(row => row.bin === '1000101' && row.key === 'dob' && row.offset === 20 && row.limit === 20).length;
    const beforeAutomaticPages = automaticPages();
    const legacyList = page.locator('#records-result > section').filter({ has: page.getByRole('heading', { level: 3, name: 'DOB BIS violations (legacy)', exact: true }) });
    assert.equal(await legacyList.locator('.record-list > li').count(), 20);
    await legacyList.locator('details > summary').first().click();
    await legacyList.getByRole('button', { name: 'Load 2 older records', exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('#records-result > section')].find(section => section.querySelector('h3')?.textContent === 'DOB BIS violations (legacy)')?.querySelectorAll('.record-list > li').length === 22);
    await finish();
    assert.match(await legacyList.locator('.record-list').textContent(), /Loose facade masonry requires repair/i);
    assert.equal(await legacyList.getByRole('button', { name: /Load .* older record/ }).count(), 0);
    assert.ok(requests.some(row => row.bin === '1000101' && row.key === 'dob' && row.offset === 20 && row.limit === 50), 'Manual browsing requests its bounded 50-row page.');
    assert.equal(automaticPages(), beforeAutomaticPages, 'Appending manual records must not start another automatic 20-row scan.');
    assert.equal(await review().textContent(), beforeSummary, 'The completed automatic review remains unchanged after manual paging.');
  });
  await check('failed older pages display incomplete coverage and retry obtains missing issues', async () => {
    failOlderPage = true; await open('1000104'); await finish('partial');
    assert.match(await review().textContent(), /partial|incomplete|unavailable|could not|failed/i);
    await review().getByRole('button', { name: 'Retry automatic review', exact: true }).waitFor();
    failOlderPage = false;
    await review().getByRole('button', { name: 'Retry automatic review', exact: true }).click();
    await finish(); assert.match(await review().textContent(), /façade|facade|masonry|exterior/i);
  });
  await check('changing buildings cancels the old scan and rejects late old-building summaries', async () => {
    blockOldPage = true; await open('1000103');
    const started = Date.now();
    while (!releaseOldPage) { if (Date.now() - started > 15000) throw new Error('The delayed older page was never requested'); await new Promise(resolve => setTimeout(resolve, 30)); }
    await page.locator('.records-bin > summary').click();
    await page.locator('#records-bin-input').fill('1000102');
    await page.getByRole('button', { name: 'Open BIN', exact: true }).click();
    await finish();
    releaseOldPage(); blockOldPage = false;
    await page.waitForFunction(() => location.search.includes('1000102'));
    assert.doesNotMatch(await review().textContent(), /LOOSE FACADE|masonry|1000103/i);
    assert.match(await review().textContent(), /no records|0 records|zero records/i);
  });
  await check('record refresh reruns the automatic review', async () => {
    await open('1000101'); await finish();
    const before = requests.filter(row => row.bin === '1000101' && row.key === 'dob' && row.offset === 20).length;
    await page.getByRole('button', { name: 'Refresh official records', exact: true }).click();
    await finish();
    assert.ok(requests.filter(row => row.bin === '1000101' && row.key === 'dob' && row.offset === 20).length > before);
  });
  await check('the summary remains readable within a phone-width viewport', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open('1000101'); await finish();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: `${output}/phone-review.png`, fullPage: true });
    await review().screenshot({ path: `${output}/phone-summary.png` });
  });
  assert.deepEqual(errors, []);
} finally {
  releaseOldPage?.();
  await fs.writeFile(`${output}/results.json`, JSON.stringify({ results, pageErrors: errors, requests }, null, 2));
  await browser.close();
}
