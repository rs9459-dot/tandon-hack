// Synthetic browser checks for the no-payment demo allowance. No paid GPT or checkout calls.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const base = process.env.EXPLORER_URL || 'http://127.0.0.1:5219/';
const output = 'output/playwright/search-quota';
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const results = [], errors = [], recordRequests = [], gptRequests = [], paymentRequests = [], cityRequests = [];
const datasets = ['3h2n-5cm9', '855j-jady', '6bgk-3dad', 'wvxf-dwi5', 'eabe-havv'];
await context.addInitScript(() => {
  window.testWebglContexts = 0;
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
    if (/webgl/i.test(String(kind))) window.testWebglContexts++;
    return getContext.call(this, kind, ...args);
  };
});
await context.route('**/api/building-summary', async route => {
  gptRequests.push(route.request().postDataJSON()?.bin);
  await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'GPT disabled in this deterministic fixture.' } }) });
});
await context.route('https://data.cityofnewyork.us/**', async route => {
  const url = new URL(route.request().url());
  const bin = (url.searchParams.get('$where') || '').match(/bin\s*=\s*'?([1-5]\d{6})/)?.[1];
  if (datasets.some(id => url.pathname.includes(id))) recordRequests.push(bin);
  await route.fulfill({ contentType: 'application/json', body: '[]' });
});
await context.route(/https?:\/\/[^/]*(?:stripe|paypal|checkout)\.[^/]+\//, async route => {
  paymentRequests.push(route.request().url());
  await route.abort();
});
const page = await context.newPage();
page.setDefaultTimeout(15000);
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => { if (/\/(?:tiles|models|textures)\//.test(new URL(request.url()).pathname)) cityRequests.push(request.url()); });
const bin = n => `10002${String(n).padStart(2, '0')}`;
async function open(n) {
  await page.goto(`${base}?view=records&bin=${bin(n)}`);
  await page.getByRole('button', { name: 'Refresh official records', exact: true }).waitFor();
  assert.match(await page.locator('#records-result').textContent(), new RegExp(bin(n)));
}
async function check(name, fn) {
  try { await fn(); results.push({ name, pass: true }); console.log('PASS', name); }
  catch (error) { results.push({ name, pass: false, message: error.message }); await page.screenshot({ path: `${output}/failure.png`, fullPage: true }); throw error; }
}
try {
  await check('five distinct buildings open, while revisiting the first does not consume a second search', async () => {
    await open(1);
    assert.equal(await page.locator('.records-header h1').textContent(), 'Safe to Sign NYC');
    await open(1);
    for (let n = 2; n <= 5; n++) await open(n);
    for (let n = 1; n <= 5; n++) assert.ok(recordRequests.includes(bin(n)));
  });
  await check('the sixth distinct building opens the exact one-time offer before querying records or GPT', async () => {
    await page.goto(`${base}?view=records&bin=${bin(6)}`);
    await page.locator('#pricing-view').waitFor();
    assert.match(await page.locator('.pricing-brand').textContent(), /Safe to Sign NYC/);
    assert.match(await page.locator('#pricing-usage').textContent(), /5.*5.*0 remaining/);
    assert.equal(await page.locator('#pricing-plan-name').textContent(), '5 more building searches');
    assert.equal(await page.locator('#pricing-plan-price').textContent(), '$10');
    assert.match(await page.locator('#pricing-plan-billing').textContent(), /\$10 USD.*five additional searches.*one time/i);
    assert.match(await page.locator('#pricing-view').textContent(), /no payment (?:is )?collected|no charge/i);
    assert.equal(recordRequests.includes(bin(6)), false);
    assert.equal(gptRequests.includes(bin(6)), false);
  });
  await check('pricing fits a phone viewport without loading the 3D city', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.equal(await page.evaluate(() => window.testWebglContexts), 0);
    assert.deepEqual(cityRequests, []);
    await page.screenshot({ path: `${output}/phone-pricing.png`, fullPage: true });
  });
  await check('the explicit no-charge demo action grants five searches and returns to the requested building', async () => {
    await page.getByRole('button', { name: /Unlock 5 demo searches.*no charge/i }).click();
    await page.waitForURL(url => url.searchParams.get('view') === 'records' && url.searchParams.get('bin') === bin(6));
    await page.getByRole('button', { name: 'Refresh official records', exact: true }).waitFor();
    assert.ok(recordRequests.includes(bin(6)));
    assert.deepEqual(paymentRequests, []);
    assert.equal(await page.locator('input[autocomplete="cc-number"], iframe[src*="stripe"]').count(), 0);
  });
  await check('five added demo searches are usable; revisits stay free and the next new building returns to plans', async () => {
    await open(6);
    for (let n = 7; n <= 10; n++) await open(n);
    await open(1);
    await page.goto(`${base}?view=records&bin=${bin(11)}`);
    await page.locator('#pricing-view').waitFor();
    assert.equal(recordRequests.includes(bin(11)), false);
    assert.equal(gptRequests.includes(bin(11)), false);
    assert.equal(await page.locator('#pricing-usage-meter').evaluate(meter => meter.value), 10);
    assert.equal(await page.locator('#pricing-usage-meter').evaluate(meter => meter.max), 10);
    await page.reload(); await page.locator('#pricing-view').waitFor();
    assert.equal(await page.locator('#pricing-usage-meter').evaluate(meter => meter.value), 10);
    assert.deepEqual(paymentRequests, []);
  });
  await check('a supplied external return link cannot send the demo unlock outside this application', async () => {
    await page.goto(`${base}?view=pricing&returnTo=${encodeURIComponent('https://example.invalid/checkout')}`);
    await page.getByRole('button', { name: /Unlock 5 demo searches.*no charge/i }).click();
    await page.waitForURL(url => url.searchParams.get('view') === 'records');
    assert.equal(new URL(page.url()).origin, new URL(base).origin);
    assert.deepEqual(paymentRequests, []);
  });
  assert.deepEqual(errors, []);
} finally {
  await fs.writeFile(`${output}/results.json`, JSON.stringify({ results, errors, recordRequests, gptRequests, paymentRequests, cityRequests }, null, 2));
  await browser.close();
}
