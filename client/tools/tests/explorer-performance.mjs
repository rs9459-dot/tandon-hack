import test from 'node:test';
import assert from 'node:assert/strict';
import { choosePerformanceProfile, performanceDefaults } from '../../src/explorer/performance.js';

test('phones without memory telemetry select low quality from touch and viewport', () => {
  assert.equal(choosePerformanceProfile({ coarsePointer: true, viewportWidth: 390 }).name, 'low');
});
test('limited memory, limited cores and data saver each request low quality', () => {
  for (const signals of [{ deviceMemory: 4 }, { hardwareConcurrency: 2 }, { saveData: true }])
    assert.equal(choosePerformanceProfile(signals).name, 'low');
});
test('explicit quality overrides detection and unknown values do not bypass it', () => {
  assert.equal(choosePerformanceProfile({ quality: 'balanced', deviceMemory: 2 }).name, 'balanced');
  assert.equal(choosePerformanceProfile({ quality: 'low', deviceMemory: 16 }).name, 'low');
  assert.equal(choosePerformanceProfile({ quality: 'invalid', deviceMemory: 2 }).name, 'low');
});
test('unknown hardware does not get misclassified from zero or missing telemetry', () => {
  assert.equal(choosePerformanceProfile().name, 'balanced');
  assert.equal(choosePerformanceProfile({ deviceMemory: 0, hardwareConcurrency: 0 }).name, 'balanced');
});
test('low budgets are smaller and balanced omits presence-based disable switches', () => {
  const low = performanceDefaults(choosePerformanceProfile({ quality: 'low' }));
  const balanced = performanceDefaults(choosePerformanceProfile({ quality: 'balanced' }));
  for (const key of ['near', 'macro', 'pr', 'sm']) assert.ok(low[key] < balanced[key]);
  assert.equal(low.noshadow, 1);
  assert.equal(Object.hasOwn(balanced, 'noshadow'), false);
  assert.equal(Object.hasOwn(balanced, 'nopost'), false);
});
