// Run against a built, isolated preview to avoid concurrent-chat HMR reloads.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
const base = process.env.EXPLORER_URL || 'http://127.0.0.1:5222/';
const output = path.resolve('output/playwright/textures'); await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
const results = [], errors = []; let context, page, requests = [];
async function open({ saveData = false, quality = 'low', records = false, desktop = false } = {}) {
  await context?.close();
  context = await browser.newContext({ viewport: desktop ? { width: 1280, height: 900 } : { width: 390, height: 844 }, isMobile: !desktop, hasTouch: !desktop, deviceScaleFactor: desktop ? 1 : 3 });
  await context.addInitScript(() => {
    const textures = new Map(), bindings = new Map(), proto = WebGL2RenderingContext.prototype;
    const bind = proto.bindTexture, drop = proto.deleteTexture, image = proto.texImage2D, storage = proto.texStorage2D;
    const targetKey = target => target >= 34069 && target <= 34074 ? 34067 : target;
    proto.bindTexture = function(target, texture) { bindings.set(target, texture); return bind.call(this, target, texture); };
    proto.deleteTexture = function(texture) { textures.delete(texture); return drop.call(this, texture); };
    proto.texImage2D = function(...args) {
      const texture = bindings.get(targetKey(args[0]));
      if (texture) textures.set(texture, { width: args.length >= 9 ? args[3] : args[5]?.width || 1, height: args.length >= 9 ? args[4] : args[5]?.height || 1 });
      return image.apply(this, args);
    };
    proto.texStorage2D = function(...args) {
      const texture = bindings.get(targetKey(args[0])); if (texture) textures.set(texture, { width: args[3], height: args[4] });
      return storage.apply(this, args);
    };
    window.__TEST_GPU_IMAGES = () => [...textures.values()];
  });
  await context.route('https://data.cityofnewyork.us/**', route => route.fulfill({ contentType: 'application/json', body: '[]' }));
  await context.route('https://geosearch.planninglabs.nyc/**', route => route.fulfill({ contentType: 'application/json', body: '{"features":[]}' }));
  if (saveData) await context.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '2g' } }));
  page = await context.newPage(); requests = []; page.setDefaultTimeout(20000);
  page.on('request', r => requests.push(new URL(r.url()).pathname));
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && /shader|WebGLProgram|VALIDATE_STATUS/i.test(m.text())) errors.push(m.text()); });
  await page.goto(`${base}?quality=${quality}${records ? '&view=records' : ''}`);
  if (!records) await page.waitForFunction(() => window.__BUILDING_EXPLORER?.picker.count > 0 && !window.__BUILDING_EXPLORER.streamer.outstanding && !window.__BUILDING_EXPLORER.streamer.fetching);
}
async function select(index = 0) {
  return page.evaluate(index => {
    const e = window.__BUILDING_EXPLORER;
    const records = [...e.picker.tiles.values()].flatMap(t => [...t.records.values()]).filter(r => [0, 1, 2, 4, 5, 7, 8].includes(r.facade.style) && r.height > 10 && r.height < 65);
    const r = records[index % records.length]; e.select(r); return { id: r.id, facade: r.facade, height: r.height };
  }, index);
}
async function ready(status = 'ready') { await page.waitForFunction(status => window.__SELECTED_BUILDING_DETAIL?.().status === status, status, { timeout: 30000 }); }
async function check(name, fn) {
  try { const data = await fn(); results.push({ name, pass: true, data }); console.log('PASS', name); }
  catch (e) { results.push({ name, pass: false, error: e.message }); console.log('FAIL', name, e.message); await page.screenshot({ path: path.join(output, `failure-${results.length}.png`) }).catch(() => {}); }
}
try {
  await open();
  await check('phone startup loads no texture bank or full simulator', async () => {
    const stats = await page.evaluate(() => window.__LITE_EXPLORER_STATS());
    assert.equal(stats.textures, 0); assert.ok(stats.tiles <= 9); assert.ok(stats.pixels <= 350000);
    assert.equal(requests.some(p => /\/textures\/|\/models\/|\/assets\/materials-|\/assets\/main-/.test(p)), false);
    await page.screenshot({ path: path.join(output, 'phone-overview.png') }); return stats;
  });
  await check('selection restores original material with one bounded wall texture', async () => {
    const selected = await select(); await ready();
    await page.locator('#building-close-up').click(); await page.waitForTimeout(1000);
    const data = await page.evaluate(() => ({ detail: window.__SELECTED_BUILDING_DETAIL(), gpu: window.__LITE_EXPLORER_STATS() }));
    assert.equal(data.detail.buildingId, selected.id); assert.equal(data.detail.textureSize, 512);
    assert.ok(data.detail.vertices <= 12000); assert.ok(data.detail.bytes <= 750000); assert.ok(data.gpu.textures <= 12);
    assert.equal(requests.filter(p => /\/textures\//.test(p)).length, 1);
    assert.equal(requests.some(p => /\/models\/|\/assets\/main-|\/fonts\//.test(p)), false);
    const images = await page.evaluate(() => window.__TEST_GPU_IMAGES());
    assert.ok(images.every(image => image.width <= 512 && image.height <= 512), JSON.stringify(images));
    await page.screenshot({ path: path.join(output, 'phone-textured-building.png') }); return data;
  });
  await check('textured scene is idle when stationary and clears GPU resources', async () => {
    await page.waitForTimeout(1500); const before = await page.evaluate(() => window.__LITE_EXPLORER_STATS().frames);
    await page.waitForTimeout(1000); assert.equal(await page.evaluate(() => window.__LITE_EXPLORER_STATS().frames), before);
    await page.evaluate(() => window.__BUILDING_EXPLORER.select(null));
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => window.__LITE_EXPLORER_STATS().textures <= 2));
    const images = await page.evaluate(() => window.__TEST_GPU_IMAGES());
    // Three retains tiny shared fallback textures (largest measured allocation: 16×16).
    // Every selection-owned 512×512 wall image must be gone.
    assert.ok(images.length <= 4 && images.every(image => image.width <= 16 && image.height <= 16), JSON.stringify(images));
  });
  await check('rapid selection cancels stale texture work and repeated selections remain bounded', async () => {
    await page.route('**/textures/*.jpg', async route => { await new Promise(r => setTimeout(r, 350)); await route.continue().catch(() => {}); });
    await select(0); const last = await select(1); await ready(); await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => window.__SELECTED_BUILDING_DETAIL().buildingId), last.id);
    for (let i = 2; i < 6; i++) { await select(i); await ready(); await page.waitForTimeout(100); }
    const stats = await page.evaluate(() => window.__LITE_EXPLORER_STATS()); assert.ok(stats.textures <= 12); return stats;
  });
  await check('texture failure leaves procedural detail and retry restores the selected surface', async () => {
    await page.unroute('**/textures/*.jpg');
    // A production build with a release asset source (src/asset-source.js) keeps verified textures in Cache Storage;
    // drop them so the injected failure is actually reached (no-op in development builds).
    await page.evaluate(async () => { if (globalThis.caches) for (const name of await caches.keys()) if (name.startsWith('valdrada-assets-')) await caches.delete(name); });
    await page.route('**/textures/*.jpg', route => route.fulfill({ status: 503, body: 'injected failure' }));
    await select(); await ready('texture-error');
    assert.equal(await page.locator('#building-detail-retry').isVisible(), true);
    await page.unroute('**/textures/*.jpg'); await page.locator('#building-detail-retry').click(); await ready();
    await page.locator('#building-detail-enabled').uncheck();
    assert.ok(await page.evaluate(() => window.__LITE_EXPLORER_STATS().textures <= 2));
  });
  await check('Data Saver defers surface downloads until explicitly requested', async () => {
    await open({ saveData: true }); await select(); await ready('data-saver');
    assert.equal(requests.some(p => /\/textures\//.test(p)), false);
    await page.locator('#building-detail-retry').click(); await ready();
    assert.equal(requests.filter(p => /\/textures\//.test(p)).length, 1);
  });
  await check('desktop selected detail is capped at 1024 and reuses the same footprint', async () => {
    await open({ quality: 'balanced', desktop: true }); const selected = await select(); await ready();
    await page.locator('#building-close-up').click(); await page.waitForTimeout(500);
    const detail = await page.evaluate(() => window.__SELECTED_BUILDING_DETAIL()); assert.equal(detail.textureSize, 1024); assert.equal(detail.buildingId, selected.id);
    await page.screenshot({ path: path.join(output, 'desktop-textured-building.png') }); return detail;
  });
  await check('records-only remains free of WebGL, facade code and textures', async () => {
    await open({ records: true }); await page.locator('#records-view').waitFor();
    assert.equal(await page.locator('canvas').count(), 0);
    assert.equal(requests.some(p => /\/textures\/|\/tiles\/|three|\/assets\/materials-|\/assets\/lite-/.test(p)), false);
  });
} finally {
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ base, results, errors }, null, 2));
  await browser.close(); console.log(JSON.stringify({ passed: results.filter(r => r.pass).length, failed: results.filter(r => !r.pass).length, errors }));
  if (results.some(r => !r.pass) || errors.length) process.exitCode = 1;
}
