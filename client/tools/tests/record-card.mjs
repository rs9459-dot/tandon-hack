import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeRecord } from '../../src/explorer/record-summary.js';
import { recordCardData, sourceCoverage } from '../../src/explorer/record-card-data.js';

test('Cycle 9C example explains history without inventing the repair, wall or dismissal date', () => {
  const record = { description: 'CYCLE 9C UNSAFE REPORT FILED', status: 'V*-DOB VIOLATION - DISMISSED', date: '2024-02-21', dispositionDate: '2025-01-28' };
  const summary = summarizeRecord('dob', record);
  const card = recordCardData({ ...summary, publishedStatus: record.status }, { bin: '1001004' });
  assert.equal(card.title, 'Unsafe exterior wall report filed');
  assert.equal(card.label, 'Dismissed');
  assert.match(summary.explanation, /Cycle 9C.*filing period/);
  assert.match(summary.explanation, /does not tell us.*today/);
  assert.match(card.location, /exact wall or floor is not listed/);
  assert.equal(card.timeline[0].event, 'Violation issued');
  assert.deepEqual(card.timeline.map(e => e.date), ['Feb 21, 2024', 'Jan 28, 2025']);
  assert.equal(card.timeline[1].event, 'Agency decision recorded');
  assert.match(card.timeline[1].note, /not a confirmed repair date/);
  assert.ok(card.unknowns.includes('Resolution date is not provided.'));
});

test('locations come only from an explicit apartment, public hall or exact facade report', () => {
  const apartment = summarizeRecord('hpd', { description: 'ROACHES IN THE ENTIRE APARTMENT LOCATED AT APT 2O, 2nd STORY' });
  assert.equal(apartment.location, 'Apartment 2O, 2nd story');
  assert.equal(summarizeRecord('hpd', { description: 'ROACHES IN THE ENTIRE APARTMENT' }).location, null);
  assert.equal(summarizeRecord('hpd', { description: 'MISSING LATCH AT PUBLIC HALL, 1st STORY' }).location, 'Public hall, 1st story');
  assert.match(recordCardData({}).location, /not provided/);
  assert.equal(summarizeRecord('dob', { description: 'NO UNSAFE REPORT FILED' }).explanation, null);
});

test('open and unrecognized status never become resolved because of a certification date', () => {
  const record = { status: 'Open', certifiedDate: '2026-08-18', currentStatus: 'NOT COMPLIED WITH' };
  const card = recordCardData({ ...summarizeRecord('hpd', record), publishedStatus: record.status });
  assert.equal(card.label, 'Open');
  assert.equal(card.timeline[0].event, 'Owner reported a correction');
  assert.match(card.timeline[0].note, /does not confirm/);
  assert.equal(recordCardData({ publishedStatus: 'NOT ACTIVE', status: 'Resolution is unconfirmed.' }).label, 'Status unclear');
});

test('coverage explains unread records and never displays an unavailable source as zero', () => {
  const partial = sourceCoverage({ total: 636, reviewed: 20, status: 'partial', complete: false });
  assert.equal(partial.label, 'Review incomplete');
  assert.match(partial.detail, /20 of 636.*616 not yet read/);
  assert.equal(partial.value, 20);
  assert.equal(sourceCoverage({ total: null, reviewed: 0, status: 'error' }).max, null);
  assert.match(sourceCoverage({ total: null, reviewed: 0, status: 'error' }).detail, /could not be checked/);
  assert.equal(sourceCoverage({ total: 20, reviewed: 20, complete: false }).label, 'Review incomplete');
  assert.equal(sourceCoverage({ total: 20, reviewed: 20, complete: true }).label, 'All records read');
});
