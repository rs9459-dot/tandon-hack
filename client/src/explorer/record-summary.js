// Readable summaries of published records, not assessments of present conditions.
// Keep unknown codes and missing dates explicit; a status update or certification
// is not evidence that a condition was repaired on that date.
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const missing = value => !clean(value) || /^(?:description not provided|not specified)$/i.test(clean(value));

function sentence(value) {
  let text = clean(value);
  if (text === text.toUpperCase()) text = text.toLowerCase();
  text = text.replace(/\bapt\s+([a-z0-9-]+)/gi, (_, unit) => `apartment ${unit.toUpperCase()}`)
    .replace(/\b(?:hpd|dob|ecb|oath|co|nyc)\b/gi, token => token.toUpperCase());
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

function housingIssue(description) {
  // Only remove a legal citation prefix if a familiar repair order follows it.
  // Other narratives, including negations, are kept intact.
  const body = description.replace(/^.*?\b(?=(?:PROPERLY REPAIR|REPAIR|REPLACE|ABATE THE INFESTATION)\b)/i, prefix => {
    const nonCitationText = prefix.replace(/\b(?:HMC|ADM|CODE|RCNY|MDL|AND)\b/gi, '').replace(/\b[A-Z]\b/g, '').replace(/[§\d\s.,;:()/\-]/g, '');
    return /§|HMC|ADM CODE|RCNY|MDL/i.test(prefix) && !nonCitationText ? '' : prefix;
  });
  const replacements = [
    [/^ABATE THE INFESTATION CONSISTING OF ROACHES\b/i, 'Roach infestation'],
    [/^ABATE THE INFESTATION CONSISTING OF (MICE|RATS|BEDBUGS)\b/i, '$1 infestation'],
    [/^REPLACE OR REPAIR THE SELF-CLOSING DOORS THAT IS MISSING OR DEFECTIVE LATCH\b/i, 'Missing or defective latch on a self-closing door'],
    [/^REPLACE OR REPAIR THE SELF-CLOSING DOORS THAT IS MISSING OR DEFECTIVE HINGES\b/i, 'Missing or defective hinges on a self-closing door'],
    [/^REPAIR, REPLACE OR PROVIDE AN APPROVED AND OPERATIONAL SMOKE DETECTING DEVICE, INSTALLED IN ACCORDANCE WITH DEPARTMENT OF BUILDINGS RULES AND REGULATIONS DEFECTIVE\b/i, 'Defective smoke detector'],
    [/^REPAIR, REPLACE OR PROVIDE AN APPROVED AND OPERATIONAL CARBON MONOXIDE DETECTING DEVICE, INSTALLED IN ACCORDANCE WITH APPLICABLE LAW AND RULES DEFECTIVE\b/i, 'Defective carbon monoxide detector'],
    [/^PROPERLY REPAIR THE SOURCE AND ABATE THE EVIDENCE OF A WATER LEAK\b/i, 'Water leak'],
    [/^REPAIR THE BROKEN OR DEFECTIVE PLASTERED SURFACES AND PAINT IN A UNIFORM COLOR\b/i, 'Broken or defective plaster'],
    [/^REPLACE WITH NEW THE MISSING\b/i, 'Missing'],
    [/^(?:PROPERLY )?REPAIR THE BROKEN OR DEFECTIVE\b/i, 'Broken or defective'],
    [/^PROPERLY REPAIR OR REPLACE THE BROKEN OR DEFECTIVE\b/i, 'Broken or defective'],
    [/^PROPERLY REPAIR WITH SIMILAR MATERIAL THE BROKEN OR DEFECTIVE\b/i, 'Broken or defective'],
  ];
  for (const [pattern, replacement] of replacements) {
    if (pattern.test(body)) return sentence(body.replace(pattern, replacement).replace(/\bLOCATED AT\b/gi, 'in').toLowerCase());
  }
  return sentence(body.toLowerCase());
}

function issueText(key, record) {
  const description = clean(record.description);
  // Expand only explicit descriptions. Do not infer an allegation from a code,
  // keywords inside a negation, or a later disposition comment.
  if (['dob', 'dobNow'].includes(key)) {
    if (/^CYCLE\s+\d+[A-C]?\s+UNSAFE REPORT FILED\.?$/i.test(description)) return 'Unsafe exterior wall report filed';
    const year = description.match(/\b(?:19|20)\d{2}\b/)?.[0];
    const cycle = year ? ` for ${year}` : '';
    if (/^FAILURE TO (?:SUBMIT|FILE) (?:AN? )?(?:EER|ENERGY EFFICIENCY REPORT)\b/i.test(description)) return `Missing energy efficiency report${cycle}.`;
    if (/^FAILURE TO FILE BENCHMARKING REPORT\b/i.test(description)) return 'Missing energy-use benchmarking report.';
    if (/^FAILURE TO DISPLAY ENERGY EFFICIENCY SCORE AND ENERGY EFFICIENCY GRADE\b/i.test(description)) return 'Required energy efficiency grade was not displayed.';
    if (/^FAILED TO FILE FINAL SPRINKLER REPORT\b/i.test(description)) return 'Missing final sprinkler compliance report.';
  }
  if (key === 'complaints') {
    const category = clean(record.complaintCategory) || description.match(/Complaint category\s+(\S+)/i)?.[1];
    return category && category !== 'not' ? `Complaint category ${category}; the city feed does not provide a plain-English description.` : 'Complaint details are not provided in this city feed.';
  }
  if (key === 'dobNow') {
    const year = description.match(/Failure To File (\d{4}) /i)?.[1];
    if (year && record.violationType === 'FTC-VT-PER-CO' && /periodic inspection affirmation of correction/i.test(description)) return `Missing filing confirming corrections for the ${year} periodic elevator inspection.`;
    if (year && record.violationType === 'FTC-BE-EXT-LP' && /external inspection affirmation of correction for LP device/i.test(description)) return `Missing filing confirming corrections for the ${year} external low-pressure boiler inspection.`;
    if (missing(description) || description === clean(record.violationType)) {
      if (record.deviceType === 'Energy Grade - LL33') return 'Energy grade compliance record; the specific condition is not described.';
      if (record.deviceType === 'Benchmarking - LL84') return 'Energy benchmarking compliance record; the specific condition is not described.';
    }
  }
  if (!missing(description) && description !== clean(record.violationType)) {
    return key === 'hpd' ? housingIssue(description) : sentence(description);
  }
  const type = clean(record.violationType) || (!missing(description) ? description : '');
  if (type) {
    if (/^E-ELEVATOR\b/i.test(type)) return 'Elevator violation; the specific condition is not described.';
    // A human-readable type can be used directly; opaque codes cannot be guessed.
    if (/\s/.test(type)) return sentence(type);
    return `Violation type ${type}; the city feed does not explain the specific condition.`;
  }
  return 'The city feed does not describe the specific condition.';
}

function statusText(key, record) {
  const status = clean(record.status).toUpperCase();
  if (key === 'complaints') {
    if (status === 'CLOSED') return 'Complaint closed by DOB.';
    if (['ACTIVE', 'OPEN'].includes(status)) return 'Complaint open in city records.';
  }
  if (key === 'hpd') {
    if (status === 'OPEN') {
      if (clean(record.currentStatus).toUpperCase() === 'NOT COMPLIED WITH') return 'Open — HPD says the repair order was not complied with.';
      return 'Open in HPD records.';
    }
    if (['CLOSE', 'CLOSED'].includes(status)) return clean(record.currentStatus).toUpperCase() === 'VIOLATION DISMISSED' ? 'Dismissed in HPD records.' : 'Closed in HPD records.';
  }
  if (record.statusState === 'active' || ['ACTIVE', 'V-DOB VIOLATION - ACTIVE'].includes(status)) return 'Active in city records.';
  if (['DISMISSED', 'V*-DOB VIOLATION - DISMISSED', 'VW*-VIOLATION - WORK W/O PERMIT DISMISSED', 'VP*-VIOLATION UNSERVED ECB- DISMISSED'].includes(status)) return 'Dismissed by the agency.';
  if (record.statusState === 'resolved' || ['RESOLVE', 'RESOLVED', 'V*-DOB VIOLATION - RESOLVED'].includes(status)) return 'Marked resolved by the agency.';
  return missing(record.status) ? 'Resolution status is not provided.' : `Resolution is unconfirmed. Published status: ${clean(record.status)}.`;
}

function explanationText(key, record) {
  const description = clean(record.description);
  if (['dob', 'dobNow'].includes(key)) {
    const unsafeCycle = description.match(/^CYCLE\s+(\d+[A-C]?)\s+UNSAFE REPORT FILED\.?$/i);
    if (unsafeCycle) return `An inspection report described unsafe conditions on the building’s outside walls. “Cycle ${unsafeCycle[1].toUpperCase()}” names the inspection filing period. This historical record does not tell us the condition of the walls today.`;
    if (/^FAILURE TO (?:SUBMIT|FILE) (?:AN? )?(?:EER|ENERGY EFFICIENCY REPORT)\b/i.test(description)) return 'The agency recorded a missing report about the building’s energy audit and system performance. This record is about reporting compliance; it does not describe a structural defect.';
    if (/^FAILURE TO FILE BENCHMARKING REPORT\b/i.test(description)) return 'The agency recorded a missing report of building energy use. A reporting violation does not, on its own, describe a structural defect.';
    if (/^FAILURE TO DISPLAY ENERGY EFFICIENCY SCORE AND ENERGY EFFICIENCY GRADE\b/i.test(description)) return 'This concerns displaying the building’s energy rating label. It is separate from an assessment of structural safety.';
    if (/^Violation Issued[- ]Failure To File \d{4} Periodic Inspection Affirmation of Correction$/i.test(description) && record.violationType === 'FTC-VT-PER-CO') return 'DOB recorded a missing filing confirming that elevator inspection defects were corrected. The published record does not establish whether the physical repairs have been completed.';
  }
  if (key === 'complaints' && clean(record.status).toUpperCase() === 'CLOSED') return 'DOB closed the complaint record. Closure alone does not say that an allegation was confirmed or that a repair was made.';
  if (key === 'ecb' && clean(record.certificationStatus)) return `Correction certification is reported separately as “${clean(record.certificationStatus)}”. A hearing outcome or paid penalty alone does not determine whether a violation is resolved.`;
  return null;
}

// Display calendar dates as published, without shifting midnight into another day.
export function formatRecordDate(value) {
  const raw = clean(value);
  let parts = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  if (!parts) {
    const american = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (american) parts = [raw, american[3], american[1], american[2]];
  }
  if (!parts) return null;
  const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1800 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
}

function dateLines(key, record) {
  const result = [], primaryLabel = record.dateLabel || (key === 'hpd' ? 'Inspected' : key === 'complaints' ? 'Entered' : 'Issued');
  const add = (label, value) => { const date = formatRecordDate(value); if (date) result.push(`${label}: ${date}`); };
  add(primaryLabel, record.date);
  if (!result.length) result.push(`${primaryLabel} date not provided`);
  const status = clean(record.status).toUpperCase();
  // HPD defines currentStatusDate as the date the current status took effect.
  // An explicit closure/dismissal therefore dates the administrative event,
  // while other status dates still cannot tell us when a record was closed.
  const hpdClosureLabel = key === 'hpd' && ['CLOSE', 'CLOSED'].includes(status) && formatRecordDate(record.currentStatusDate)
    ? ({ 'VIOLATION CLOSED': 'Closed in city records', 'VIOLATION DISMISSED': 'Dismissed in city records' })[clean(record.currentStatus).toUpperCase()]
    : null;
  const statusDate = record.statusDate || record.currentStatusDate || record.dispositionDate;
  if (hpdClosureLabel) add(hpdClosureLabel, record.currentStatusDate);
  else add(record.statusDateLabel || (record.currentStatusDate ? 'Status updated' : 'Disposition recorded'), statusDate);
  if (key === 'complaints') add('Inspected', record.inspectionDate);
  add('Owner certified correction (not confirmation of closure)', record.certifiedDate);
  const ended = record.statusState === 'resolved' || ['CLOSE', 'CLOSED', 'RESOLVE', 'RESOLVED', 'DISMISSED', 'V*-DOB VIOLATION - RESOLVED', 'V*-DOB VIOLATION - DISMISSED'].includes(status);
  if (ended && !hpdClosureLabel) {
    // Only a dedicated resolution field is eligible for this label, never an
    // inspection, issue, hearing, disposition, payment or certification date.
    if (formatRecordDate(record.resolvedDate)) add('Resolution recorded', record.resolvedDate);
    else result.push(key === 'complaints' || key === 'hpd' ? 'Closure date not provided' : 'Resolution date not provided');
  }
  return [...new Set(result)];
}

function severityText(key, record) {
  const value = clean(record.class).toUpperCase();
  if (key === 'hpd') return ({ A: 'HPD Class A: non-hazardous housing violation', B: 'HPD Class B: hazardous housing violation', C: 'HPD Class C: immediately hazardous housing violation', I: 'HPD Class I: information order' })[value] || null;
  return !missing(record.class) ? `Agency classification: ${clean(record.class)}` : null;
}

export function summarizeRecord(sectionKey, record = {}) {
  const description = clean(record.description);
  // Preserve only locations actually named in the record, never a nearby address.
  const apartment = description.match(/\bAPT\s+([A-Z0-9-]+)\s*(?:,\s*(\d+(?:ST|ND|RD|TH)\s+(?:STORY|FLOOR)))?/i)
    || description.match(/\bAPARTMENT\s+([A-Z0-9-]*\d[A-Z0-9-]*)\s*(?:,\s*(\d+(?:ST|ND|RD|TH)\s+(?:STORY|FLOOR)))?/i);
  const hall = description.match(/\bPUBLIC HALL(?:,\s*\d+(?:ST|ND|RD|TH)\s+STORY)?/i);
  const facade = ['dob', 'dobNow'].includes(sectionKey) && /^CYCLE\s+\d+[A-C]?\s+UNSAFE REPORT FILED\.?$/i.test(description);
  const location = apartment ? `Apartment ${apartment[1].toUpperCase()}${apartment[2] ? `, ${apartment[2].toLowerCase()}` : ''}`
    : hall ? sentence(hall[0].toLowerCase()) : facade ? 'Building exterior; the exact wall or floor is not listed.' : null;
  return { issue: issueText(sectionKey, record), explanation: explanationText(sectionKey, record), status: statusText(sectionKey, record), dates: dateLines(sectionKey, record), severity: severityText(sectionKey, record), location };
}
