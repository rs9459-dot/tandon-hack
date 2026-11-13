import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeRecord, formatRecordDate } from '../../src/explorer/record-summary.js';

test('HPD actual open door record explains condition and does not turn certification into resolution', () => {
  const result = summarizeRecord('hpd', { class: 'C', status: 'Open', currentStatus: 'NOT COMPLIED WITH', date: '2026-07-29T00:00:00.000', statusDate: '2026-08-21T00:00:00.000', statusDateLabel: 'Status updated', certifiedDate: '2026-08-18T00:00:00.000', description: '§ 27-2005, 27-2007, 27-2041.1 HMC, §238, § 309; § 107 (2) ( C) MDL AND 28 RCNY §25-171: REPLACE OR REPAIR THE SELF-CLOSING DOORS THAT IS MISSING OR DEFECTIVE LATCH AT DOOR LEADING TO WEST SECTION AT PUBLIC HALL, 1st STORY' });
  assert.match(result.issue, /Missing or defective latch on a self-closing door/i);
  assert.match(result.issue, /public hall, 1st story/i);
  assert.doesNotMatch(result.issue, /§/);
  assert.match(result.status, /Open.*not complied with/);
  assert.match(result.severity, /immediately hazardous housing/);
  assert.ok(result.dates.includes('Status updated: Aug 21, 2026'));
  assert.ok(result.dates.some(line => /Owner certified correction \(not confirmation of closure\): Aug 18, 2026/.test(line)));
  assert.ok(!result.dates.some(line => /^Resolution|^Closed/.test(line)));
});

test('HPD actual roaches and alarms preserve affected apartment rather than asserting building-wide hazard', () => {
  const result = summarizeRecord('hpd', { status: 'Open', description: 'HMC ADM CODE: § 27-2017.4 ABATE THE INFESTATION CONSISTING OF ROACHES IN THE ENTIRE APARTMENT LOCATED AT APT 2O, 2nd STORY' });
  assert.match(result.issue, /^Roach infestation.*apartment 2O, 2nd story/i);
  const alarm = summarizeRecord('hpd', { status: 'Open', description: '§ 27-2045(B)(1)(B) HMC, § 12-06, § 12-07, § 12-09 RCNY REPAIR, REPLACE OR PROVIDE AN APPROVED AND OPERATIONAL CARBON MONOXIDE DETECTING DEVICE, INSTALLED IN ACCORDANCE WITH APPLICABLE LAW AND RULES DEFECTIVE IN THE ENTIRE APARTMENT LOCATED AT APT 5G, 5th STORY' });
  assert.match(alarm.issue, /^Defective carbon monoxide detector.*apartment 5G/i);
});

test('unknown complaint codes remain explicitly unexplained, closed is not fixed', () => {
  const result = summarizeRecord('complaints', { complaintCategory: '30', status: 'CLOSED', date: '2024-01-02', dispositionDate: '2024-02-03' });
  assert.match(result.issue, /category 30.*does not provide a plain-English description/);
  assert.match(result.status, /Complaint closed by DOB/);
  assert.ok(result.dates.includes('Disposition recorded: Feb 3, 2024'));
  assert.ok(result.dates.includes('Closure date not provided'));
});

test('no known status, opaque violation type and absent dates do not manufacture explanations', () => {
  const result = summarizeRecord('dobNow', { violationType: 'XYZ-UNKNOWN', status: 'NOT ACTIVE' });
  assert.match(result.issue, /XYZ-UNKNOWN.*does not explain/);
  assert.match(result.status, /Resolution is unconfirmed/);
  assert.deepEqual(result.dates, ['Issued date not provided']);
});

test('resolved legacy record preserves historic issue and separates disposition from repair date', () => {
  const result = summarizeRecord('dob', { description: 'FAILURE TO FILE ANNUAL BOILER INSPECTION', status: 'V*-DOB VIOLATION - RESOLVED', date: '2017-01-15', dispositionDate: '2018-03-01' });
  assert.match(result.issue, /Failure to file annual boiler inspection/);
  assert.match(result.status, /Marked resolved/);
  assert.deepEqual(result.dates, ['Issued: Jan 15, 2017', 'Disposition recorded: Mar 1, 2018', 'Resolution date not provided']);
});

test('dismissal and negated structural descriptions retain their meaning', () => {
  const result = summarizeRecord('ecb', { status: 'Dismissed', description: 'NO STRUCTURAL DAMAGE OBSERVED', date: '2020-10-01' });
  assert.equal(result.issue, 'No structural damage observed');
  assert.match(result.status, /Dismissed by the agency/);
  assert.ok(result.dates.includes('Resolution date not provided'));
});

test('calendar formatting preserves dates and rejects impossible dates', () => {
  assert.equal(formatRecordDate('2026-07-29T00:00:00.000'), 'Jul 29, 2026');
  assert.equal(formatRecordDate('11/12/2026'), 'Nov 12, 2026');
  assert.equal(formatRecordDate('2026-02-30'), null);
  assert.equal(formatRecordDate('unknown'), null);
});


test('known inspection filing remarks explain the missing paperwork without alleging unsafe equipment', () => {
  const elevator = summarizeRecord('dobNow', { violationType: 'FTC-VT-PER-CO', deviceType: 'Elevators', description: 'Violation Issued-Failure To File 2025 Periodic Inspection Affirmation of Correction', status: 'Active' });
  assert.equal(elevator.issue, 'Missing filing confirming corrections for the 2025 periodic elevator inspection.');
  const boiler = summarizeRecord('dobNow', { violationType: 'FTC-BE-EXT-LP', deviceType: 'Boiler', description: 'Violation Issued-Failure To File 2020 External Inspection Affirmation of Correction for LP Device', status: 'Active' });
  assert.equal(boiler.issue, 'Missing filing confirming corrections for the 2020 external low-pressure boiler inspection.');
  const energy = summarizeRecord('dobNow', { violationType: 'FTP-EN-EGRDEA', deviceType: 'Energy Grade - LL33', description: 'FTP-EN-EGRDEA' });
  assert.match(energy.issue, /Energy grade compliance.*specific condition is not described/);
});

test('negation before a repair phrase cannot be stripped with legal boilerplate', () => {
  const result = summarizeRecord('hpd', { description: '§ 27-2005 HMC NO NEED TO REPAIR THE WALL' });
  assert.match(result.issue, /no need to repair the wall/i);
});


test('mixed-case replacement output and more HPD repair orders stay readable', () => {
  const missing = summarizeRecord('hpd', { description: '§ 27-2005 ADM CODE REPLACE WITH NEW THE MISSING LIGHT FIXTURE LOCATED AT APT 5F, 5th STORY' });
  assert.equal(missing.issue, 'Missing light fixture in apartment 5F, 5th story');
  const hinges = summarizeRecord('hpd', { description: '§ 27-2005 ADM CODE PROPERLY REPAIR THE BROKEN OR DEFECTIVE HINGES AT DOOR LOCATED AT APT 2O' });
  assert.equal(hinges.issue, 'Broken or defective hinges at door in apartment 2O');
  const elevator = summarizeRecord('dob', { description: 'E-ELEVATOR ELEVATORREQUIRED', violationType: 'E-ELEVATOR ELEVATORREQUIRED' });
  assert.equal(elevator.issue, 'Elevator violation; the specific condition is not described.');
});

test('explicit HPD closure and dismissal status dates describe the administrative event', () => {
  for (const [currentStatus, label] of [['VIOLATION CLOSED', 'Closed'], ['VIOLATION DISMISSED', 'Dismissed']]) {
    const record = { status: 'Close', currentStatus, date: '2026-07-29', currentStatusDate: '2026-10-30', statusDate: '2026-10-30', statusDateLabel: 'Status updated' };
    const result = summarizeRecord('hpd', record);
    assert.ok(result.dates.includes(`${label} in city records: Oct 30, 2026`));
    assert.ok(!result.dates.some(line => /Closure date not provided|Status updated|repair date/i.test(line)));
    assert.ok(summarizeRecord('hpd', { ...record, currentStatusDate: null }).dates.includes('Closure date not provided'));
  }
  const open = summarizeRecord('hpd', { status: 'Open', currentStatus: 'NOT COMPLIED WITH', currentStatusDate: '2026-08-21' });
  assert.ok(open.dates.includes('Status updated: Aug 21, 2026'));
  assert.ok(!open.dates.some(line => /Closed|Dismissed/.test(line)));
  const unknown = summarizeRecord('hpd', { status: 'Close', currentStatus: 'UNKNOWN', currentStatusDate: '2026-08-21' });
  assert.ok(unknown.dates.includes('Closure date not provided'));
});

test('self-closing door hinges use the same readable condition as latch records', () => {
  const result = summarizeRecord('hpd', { description: '§ 27-2005 HMC REPLACE OR REPAIR THE SELF-CLOSING DOORS THAT IS MISSING OR DEFECTIVE HINGES AT PUBLIC HALL, 1st STORY' });
  assert.equal(result.issue, 'Missing or defective hinges on a self-closing door at public hall, 1st story');
});

test('Pine Street energy filings become readable without inventing structural damage or erasing the year', () => {
  const eer = summarizeRecord('dob', { description: 'FAILURE TO SUBMIT AN EER PER AD. CODE SEC. 28-308.4 - MULTIPLE YEARS (2022)', status: 'V*-DOB VIOLATION - DISMISSED' });
  assert.equal(eer.issue, 'Missing energy efficiency report for 2022.');
  assert.match(eer.explanation, /energy audit/);
  assert.match(eer.status, /Dismissed/);
  const benchmarking = summarizeRecord('dob', { description: 'FAILURE TO FILE BENCHMARKING REPORT OF ENERGY USE AS PER AD. CODE SEC. 28-309.4' });
  assert.equal(benchmarking.issue, 'Missing energy-use benchmarking report.');
  const negated = summarizeRecord('dob', { description: 'NO FAILURE TO FILE BENCHMARKING REPORT WAS FOUND' });
  assert.match(negated.issue, /^No failure/);
  assert.equal(negated.explanation, null);
});

test('Pine elevator correction filing and closed complaints distinguish records from physical repairs', () => {
  const elevator = summarizeRecord('dobNow', { violationType: 'FTC-VT-PER-CO', description: 'Violation Issued-Failure To File 2025 Periodic Inspection Affirmation of Correction', status: 'Active' });
  assert.match(elevator.explanation, /does not establish whether the physical repairs/);
  assert.match(elevator.status, /Active/);
  const closed = summarizeRecord('complaints', { status: 'CLOSED' });
  assert.match(closed.explanation, /Closure alone does not say/);
});

test('explicit unserved ECB dismissal is described as dismissal, never repair', () => {
  const row = summarizeRecord('dob', { status: 'VP*-VIOLATION UNSERVED ECB- DISMISSED', statusState: 'resolved' });
  assert.equal(row.status, 'Dismissed by the agency.');
  assert.ok(row.dates.includes('Resolution date not provided'));
});
