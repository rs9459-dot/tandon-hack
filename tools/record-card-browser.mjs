// Deterministic fixtures based on the supplied example; no live agency audit.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const base = process.env.EXPLORER_URL || 'http://127.0.0.1:5219/';
const output = 'output/playwright/record-card';
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
page.setDefaultTimeout(15000);
const errors = [], results = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/api/building-summary', route => route.fulfill({ status: 503, body: '{"error":{"code":"NOT_CONFIGURED"}}' }));
await page.route('https://data.cityofnewyork.us/**', route => route.fulfill({ contentType: 'application/json', body: '[]' }));
async function check(name, fn) { await fn(); results.push(name); console.log('PASS', name); }
try {
  await page.goto(`${base}?view=records`);
  await page.waitForSelector('#records-result', { state: 'attached' });
  await page.evaluate(async () => {
    const { reviewBuildingRecords } = await import('/src/explorer/building-review.js');
    const { renderBuildingReview } = await import('/src/explorer/building-review-panel.js');
    const bin = '1001004', sourceUrl = 'https://data.cityofnewyork.us/resource/3h2n-5cm9.json';
    const row = { bin, id: '2752535', description: 'CYCLE 9C UNSAFE REPORT FILED', status: 'V*-DOB VIOLATION - DISMISSED', date: '2024-02-21', dispositionDate: '2025-01-28', sourceUrl: `${sourceUrl}?record=2752535` };
    const records = [row, ...Array.from({ length: 19 }, (_, i) => ({ ...row, id: `other-${i}`, description: 'FAILURE TO FILE BENCHMARKING REPORT' }))];
    const snapshot = await reviewBuildingRecords({ bin, retrievedAt: '2026-11-12T22:00:00Z', sections: [{ key: 'dob', label: 'DOB BIS violations (legacy)', sourceUrl, status: 'ok', records, total: 636 }] }, { maxPagesPerSource: 0 });
    const result = document.querySelector('#records-result'); result.hidden = false; result.classList.add('live-records');
    const mount = document.createElement('section'); result.append(mount);
    window.repaintRecordFixture = () => renderBuildingReview(mount, snapshot, { bin, address: 'Selected building · BIN 1001004' });
    window.repaintRecordFixture();
  });
  const card = page.locator('.record-card[data-record-id="2752535"]');
  await check('example has readable what, where, status and event dates', async () => {
    const text = await card.textContent();
    assert.match(text, /Unsafe exterior wall report filed/);
    assert.match(text, /What happened.*Where.*Current record status.*When.*What this tells you/);
    assert.match(text, /Jan 28, 2025Agency decision recorded/);
    assert.match(text, /exact wall or floor is not listed/);
    assert.equal(await card.locator('.record-card-status').textContent(), 'Dismissed');
    assert.match(await page.locator('.building-review-coverage-box').textContent(), /20 of 636.*616 not yet read/);
    assert.equal(await page.getByRole('progressbar').getAttribute('max'), '636');
    assert.equal(await page.getByRole('progressbar').getAttribute('value'), '20');
  });
  await check('keyboard evidence disclosure and focus survive progress repaint', async () => {
    const toggle = card.locator('.record-card-original > summary');
    await toggle.focus(); await page.keyboard.press('Enter');
    assert.equal(await card.locator('.record-card-original').getAttribute('open'), '');
    await page.evaluate(() => window.repaintRecordFixture());
    assert.equal(await toggle.evaluate(node => node === document.activeElement), true);
    assert.equal(await card.locator('.record-card-original').getAttribute('open'), '');
    assert.notEqual(await toggle.evaluate(node => getComputedStyle(node).outlineStyle), 'none');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    assert.equal(await card.locator('.record-card-link').evaluate(node => node === document.activeElement), true);
  });
  await check('desktop, phone and narrow zoom-equivalent layout fit and controls are touch-sized', async () => {
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await card.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      for (const selector of ['.record-card-link', '.record-card-original > summary']) {
        assert.ok((await card.locator(selector).boundingBox()).height >= 44);
      }
      await card.screenshot({ path: `${output}/card-${width}.png` });
    }
  });
  await check('collapsing source details survives subsequent updates', async () => {
    const sources = page.locator('.building-review-sources');
    await sources.locator(':scope > summary').click();
    await page.evaluate(() => window.repaintRecordFixture());
    assert.equal(await sources.getAttribute('open'), null);
  });
  assert.deepEqual(errors, []);
} finally {
  await fs.writeFile(`${output}/results.json`, JSON.stringify({ passed: results, pageErrors: errors }, null, 2));
  await browser.close();
}
