// Presentation only: retain the meanings and order of the sourced date fields.
export function recordCardData(example, { bin, address } = {}) {
  const raw = String(example.publishedStatus || '').trim().toUpperCase();
  const status = String(example.status || 'Status not provided.');
  let label = 'Status unclear', tone = 'unknown';
  if (/^(?:V\*-DOB VIOLATION - )?DISMISSED$/.test(raw) || /^Dismissed\b/.test(status)) { label = 'Dismissed'; tone = 'historical'; }
  else if (['CLOSE', 'CLOSED'].includes(raw) || /^(?:Closed|Complaint closed)\b/.test(status)) { label = 'Closed'; tone = 'historical'; }
  else if (['RESOLVE', 'RESOLVED', 'V*-DOB VIOLATION - RESOLVED'].includes(raw) || /^Marked resolved\b/.test(status)) { label = 'Resolved'; tone = 'historical'; }
  else if (['OPEN', 'ACTIVE', 'V-DOB VIOLATION - ACTIVE'].includes(raw) || /^(?:Active in|Open in|Open —|Complaint open)\b/.test(status)) { label = 'Open'; tone = 'open'; }
  const timeline = [], unknowns = [];
  for (const line of example.dates || []) {
    const split = line.indexOf(': ');
    if (split < 0) { unknowns.push(line.replace(/not provided$/, 'is not provided.')); continue; }
    const sourceLabel = line.slice(0, split), date = line.slice(split + 2);
    const event = ({ Issued: 'Violation issued', Entered: 'Complaint entered', Inspected: 'Inspection recorded', 'Disposition recorded': 'Agency decision recorded', 'Status updated': 'Record status updated', 'Owner certified correction (not confirmation of closure)': 'Owner reported a correction' })[sourceLabel] || sourceLabel;
    const note = sourceLabel === 'Disposition recorded' ? 'The city calls this a disposition date. It is not a confirmed repair date.'
      : sourceLabel.startsWith('Owner certified') ? 'Owner certification does not confirm agency closure.' : null;
    timeline.push({ date, event, note });
  }
  return {
    title: example.issue || 'Issue details not provided', label, tone, status,
    building: address || (bin ? `Building ID (BIN) ${bin}` : 'Selected building'),
    location: example.location || 'Exact location within the building is not provided.',
    timeline, unknowns,
    outcome: tone === 'historical' ? `${label} describes the city record. It does not confirm whether or when repairs were completed.` : 'This record does not establish the building’s current structural safety.',
  };
}

export function sourceCoverage(source) {
  const reviewed = Math.max(0, Number(source.reviewed) || 0);
  const knownTotal = Number.isSafeInteger(source.total) && source.total >= 0;
  const total = knownTotal ? source.total : null;
  const count = n => n.toLocaleString('en-US');
  if (source.status === 'error') return { label: 'Source unavailable', detail: `${count(reviewed)} records read. The total and remaining history could not be checked.`, value: null, max: null };
  if (!knownTotal) return { label: 'Total unknown', detail: `${count(reviewed)} records read. We could not confirm how many more records exist.`, value: null, max: null };
  if (source.complete && reviewed === total) return { label: 'All records read', detail: `${count(reviewed)} of ${count(total)} records read from this source.`, value: total, max: total || null };
  const remaining = Math.max(0, total - reviewed);
  return { label: source.status === 'reviewing' ? 'Reading more records' : 'Review incomplete', detail: `${count(reviewed)} of ${count(total)} records read${remaining ? ` · ${count(remaining)} not yet read` : ' · completeness could not be confirmed'}. Findings below cover only the records read.`, value: Math.min(reviewed, total), max: total || null };
}
