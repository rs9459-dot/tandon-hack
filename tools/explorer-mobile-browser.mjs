// Isolated, deterministic phone/browser regression checks. Never connects to a user's browser.
// Start npm run dev, then node tools/explorer-mobile-browser.mjs.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { unproject } from '../client/src/shared/geo.js';
import { interiorPoint } from '../client/src/explorer/identity.js';

const base = process.env.EXPLORER_URL || 'http://127.0.0.1:5219/';
const output = path.resolve('output/playwright/mobile');
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
const results = [], pageErrors = [], fixtures = new Map();
let page, context, requestPaths = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function check(name, fn) {
  const started = Date.now();
  try { const detail = await fn(); results.push({ name, pass: true, durationMs: Date.now() - started, ...(detail ? { detail } : {}) }); console.log('PASS', name); }
  catch (error) { results.push({ name, pass: false, message: error.message, durationMs: Date.now() - started }); console.log('FAIL', name, error.message); await page?.screenshot({ path: path.join(output, `failure-${results.length}.png`) }).catch(() => {}); }
}
function addFixture(record, bin, label, delay = 0) {
  const closeRing = ring => { const points = ring.map(p => unproject(...p)); return [...points, points[0]]; };
  const [lon, lat] = unproject(...interiorPoint(record));
  const fixture = { record, bin, label, delay, lon, lat, bbl: '1000010001', footprint: { bin, base_bbl: '1000010001', the_geom: { type: 'Polygon', coordinates: [record.footprint, ...record.holes].map(closeRing) } } };
  fixtures.set(bin, fixture); return fixture;
}
const feature = f => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [f.lon, f.lat] }, properties: { label: f.label, addendum: { pad: { bin: f.bin, bbl: f.bbl } } } });
async function routeNYC(route) {
  const url = new URL(route.request().url());
  let body;
  if (url.hostname === 'geosearch.planninglabs.nyc') {
    const text = url.searchParams.get('text')?.toLowerCase() || '';
    body = { features: [...fixtures.values()].filter(f => url.pathname.endsWith('/reverse') || f.label.toLowerCase().includes(text)).map(feature) };
  } else {
    const where = url.searchParams.get('$where') || '';
    const bin = where.match(/bin\s*=\s*'?([1-5]\d{6})/)?.[1];
    const fixture = fixtures.get(bin);
    if (url.pathname.includes('5zhs-2jue')) body = fixture ? [fixture.footprint] : [];
    else if (fixture && url.pathname.includes('wvxf-dwi5')) {
      if (fixture.delay) await sleep(fixture.delay);
      body = url.searchParams.has('$group') ? [{ violationstatus: 'Open', class: 'B', count: '2' }]
        : [{ bin, violationid: `fixture-${bin}`, inspectiondate: '2026-11-01T00:00:00', violationstatus: 'Open', class: 'B', novdescription: `${fixture.label} fixture record`, currentstatus: 'NOV SENT' }];
    } else body = [];
  }
  await route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }).catch(() => {});
}
async function newPage(viewport = { width: 390, height: 844 }, noGL = false, mobile = true) {
  await context?.close();
  context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 3 : 2 });
  // Deterministic checks must never call the paid GPT endpoint.
  await context.route('**/api/building-summary', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'GPT intentionally disabled in this fixture.' } }) }));
  await context.route('https://geosearch.planninglabs.nyc/**', routeNYC);
  await context.route('https://data.cityofnewyork.us/**', routeNYC);
  if (noGL) await context.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) { return type === 'webgl2' ? null : original.call(this, type, ...args); };
  });
  page = await context.newPage(); page.setDefaultTimeout(15000); requestPaths = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => requestPaths.push(new URL(request.url()).pathname));
}
async function ready() {
  await page.waitForFunction(() => {
    const e = window.__BUILDING_EXPLORER, s = e?.streamer;
    return e?.picker.count > 0 && !s.fetching && !s.queue.length && !s.outstanding && getComputedStyle(document.querySelector('#loading')).display === 'none';
  }, null, { timeout: 45000 });
}
async function search(label) {
  await page.getByRole('combobox', { name: 'Find an NYC building' }).fill(label);
  const option = page.getByRole('option', { name: label, exact: true });
  await option.waitFor({ state: 'visible' }); await option.click();
}
async function matched(bin) { await page.waitForFunction(bin => window.__BUILDING_EXPLORER?.connection.state.identity?.bin === bin && window.__BUILDING_EXPLORER.connection.state.identity.modelMatched && !window.__BUILDING_EXPLORER.connection.state.loadingRecords, bin, { timeout: 30000 }); }
try {
  await newPage();
  await check('phone starts with low quality and a bounded lightweight renderer', async () => {
    const start = Date.now(); await page.goto(base); await ready();
    const stats = await page.evaluate(() => ({ quality: document.body.dataset.quality, ...window.__LITE_EXPLORER_STATS() }));
    assert.equal(stats.quality, 'low'); assert.ok(stats.pixels <= 390 * 844); assert.ok(stats.tiles <= 9); assert.equal(stats.textures, 0);
    assert.equal(requestPaths.some(p => /\/(models|textures)\//.test(p) || /\/(?:src\/main\.js|assets\/main-[^/]+\.js)$/.test(p)), false);
    const records = await page.evaluate(() => [...window.__BUILDING_EXPLORER.picker.tiles.values()].flatMap(t => [...t.records.values()]).filter(r => r.footprint.length >= 4).slice(0, 3));
    assert.equal(records.length, 3);
    addFixture(records[0], '1000001', '10 Fixture Street, Manhattan, NY');
    addFixture(records[1], '1000002', '20 Slow Fixture Street, Manhattan, NY', 1000);
    addFixture(records[2], '1000003', '30 Fast Fixture Street, Manhattan, NY');
    fixtures.set('location-only', { ...fixtures.get('1000001'), bin: null, bbl: null, label: '40 Location Street, Manhattan, NY' });
    await page.screenshot({ path: path.join(output, 'phone-map.png') });
    return { usableMs: Date.now() - start, ...stats };
  });
  await check('idle map draws no extra GPU frames', async () => {
    await sleep(1000); const before = await page.evaluate(() => window.__LITE_EXPLORER_STATS());
    await sleep(1000); const after = await page.evaluate(() => window.__LITE_EXPLORER_STATS());
    assert.equal(after.frames, before.frames); return { idleFrames: after.frames - before.frames };
  });
  await check('phone search controls and borough controls do not overlap', async () => {
    const rects = await page.evaluate(() => {
      const r = e => { const b = document.querySelector(e).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, width: b.width }; };
      return { search: r('#address-search'), boroughs: r('.place-nav'), scrollWidth: document.documentElement.scrollWidth, width: innerWidth };
    });
    assert.ok(rects.search.bottom <= rects.boroughs.top + 1, JSON.stringify(rects));
    assert.ok(rects.scrollWidth <= rects.width);
    assert.equal(await page.locator('#sheet-body').evaluate(el => el.inert), true);
    await page.locator('#sheet-toggle').click(); assert.equal(await page.locator('#sheet-body').evaluate(el => el.inert), false);
    await page.locator('#sheet-toggle').click(); assert.equal(await page.locator('#sheet-body').evaluate(el => el.inert), true);
  });
  await check('address search connects the exact model and official record BIN', async () => {
    await search(fixtures.get('1000001').label); await matched('1000001');
    assert.equal(await page.evaluate(() => window.__BUILDING_EXPLORER.selected.id), fixtures.get('1000001').record.id);
    assert.match(await page.locator('#live-profile').innerText(), /BIN 1000001/);
    assert.match(await page.locator('#live-profile').innerText(), /HPD housing violations/);
    assert.equal(await page.locator('#case-profile').isVisible(), false);
    await page.screenshot({ path: path.join(output, 'phone-building-records.png') });
  });
  await check('selected-address status leaves borough buttons reachable', async () => {
    const blocked = await page.evaluate(() => {const nav=document.querySelector('.place-nav');const b=nav.getBoundingClientRect();const target=document.elementFromPoint(b.left+30,b.top+20);return !nav.contains(target);});
    assert.equal(blocked, false, 'Search status covers borough buttons after selection');
  });
  await check('rapid address changes never attach the slower buildings records to the new building', async () => {
    await search(fixtures.get('1000002').label);
    await search(fixtures.get('1000003').label); await matched('1000003'); await sleep(1300);
    const state = await page.evaluate(() => window.__BUILDING_EXPLORER.connection.state);
    assert.equal(state.identity.bin, '1000003'); assert.equal(state.records.bin, '1000003');
    assert.doesNotMatch(await page.locator('#live-profile').innerText(), /20 Slow Fixture/);
  });
  await check('two-finger gesture never changes the selected building', async () => {
    const before = await page.evaluate(() => window.__BUILDING_EXPLORER.selected.id);
    if (await page.locator('#sheet-toggle').getAttribute('aria-expanded') === 'true') await page.locator('#sheet-toggle').click();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 130, y: 400, id: 1 }, { x: 220, y: 400, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach(); await sleep(100);
    assert.equal(await page.evaluate(() => window.__BUILDING_EXPLORER.selected?.id), before);
    await page.locator('#sheet-toggle').click();
  });
  await check('watching and the local report draft remain usable on a phone', async () => {
    await page.locator('#save-building').click(); assert.equal(await page.locator('#go-saved').isEnabled(), true);
    await page.locator('#open-report').click(); await page.locator('#report-address').fill('30 Fast Fixture Street');
    await page.locator('#report-description').fill('Test-only local draft; no report is filed.');
    assert.equal(await page.locator('#report-section').isVisible(), true);
    await page.locator('#close-report').click();
  });
  await check('320px phone supports search and a reachable details toggle', async () => {
    await page.setViewportSize({ width: 320, height: 568 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('#sheet-toggle').click(); await page.locator('#sheet-toggle').click();
    await search(fixtures.get('1000001').label); await matched('1000001');
    await page.screenshot({ path: path.join(output, 'small-phone.png') });
    assert.equal(await page.locator('.panel').evaluate(el => el.scrollTop), 0, 'New address should reveal its details from the top');
  });
  await check('keyboard selection opens the highlighted address', async () => {
    const input = page.getByRole('combobox', { name: 'Find an NYC building' });
    await input.fill(fixtures.get('1000003').label); await page.getByRole('option', { name: fixtures.get('1000003').label, exact: true }).waitFor();
    await input.press('ArrowDown'); await input.press('Enter'); await matched('1000003');
  });
  await check('balanced mode keeps GPU memory and pixel use bounded', async () => {
    await page.goto(`${base}?quality=balanced&bin=1000001`); await ready(); await matched('1000001');
    await page.waitForFunction(() => ['ready', 'texture-error', 'limited'].includes(window.__SELECTED_BUILDING_DETAIL?.().status));
    const stats = await page.evaluate(() => window.__LITE_EXPLORER_STATS());
    assert.equal(stats.quality, 'balanced'); assert.ok(stats.pixels <= 1000000); assert.ok(stats.textures <= 12); assert.ok(stats.tiles <= 9); return stats;
  });
  await check('desktop search and borough navigation do not overlap', async () => {
    await newPage({ width: 1440, height: 900 }, false, false); await page.goto(base); await ready();
    const rects = await page.evaluate(() => { const r = s => {const b = document.querySelector(s).getBoundingClientRect();return {top:b.top,bottom:b.bottom}};return {search:r('#address-search'),nav:r('.place-nav')}; });
    await page.screenshot({ path: path.join(output, 'desktop-map.png') });
    assert.ok(rects.search.bottom <= rects.nav.top, JSON.stringify(rects));
  });
  await check('first records-only address without BIN shows an unverified result', async () => {
    await newPage({ width: 390, height: 844 }, true); await page.goto(`${base}?view=records`);
    await page.getByRole('combobox', { name: 'Find an NYC building' }).fill(fixtures.get('location-only').label);
    await page.getByRole('option', { name: /40 Location Street/ }).click();
    await page.locator('#records-result').waitFor({ state: 'visible' });
    assert.match(await page.locator('#records-result').innerText(), /no verified building BIN/i);
    assert.equal(new URL(page.url()).searchParams.has('bin'), false);
    assert.equal(requestPaths.some(p => p.includes('/resource/')), false);
  });
  await check('records-only deep link loads without GPU, city tiles, or Three.js', async () => {
    await newPage({ width: 390, height: 844 }, true); await page.goto(`${base}?view=records&bin=1000001`);
    await page.getByText('BIN 1000001', { exact: false }).first().waitFor({ state: 'visible', timeout: 20000 });
    assert.equal(await page.locator('canvas').count(), 0);
    assert.equal(requestPaths.some(p => /\/(tiles|models|textures)\//.test(p) || /three|\/lite(?:-|\.js)|\/(?:src\/main\.js|assets\/main-[^/]+\.js)/.test(p)), false);
    await page.screenshot({ path: path.join(output, 'records-only.png') });
    return { requests: requestPaths }; 
  });
  await check('unavailable WebGL falls back to usable address records', async () => {
    await newPage({ width: 320, height: 568 }, true); await page.goto(base);
    await page.getByRole('combobox', { name: 'Find an NYC building' }).waitFor({ state: 'visible', timeout: 20000 });
    await search(fixtures.get('1000001').label);
    await page.getByText('BIN 1000001', { exact: false }).first().waitFor({ state: 'visible' });
    assert.equal(await page.locator('canvas').count(), 0);
  });
} finally {
  const report = { timestamp: new Date().toISOString(), base, results, pageErrors };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  if (results.some(r => !r.pass) || pageErrors.length) process.exitCode = 1;
  console.log(JSON.stringify({ passed: results.filter(r => r.pass).length, failed: results.filter(r => !r.pass).length, pageErrors }));
}
