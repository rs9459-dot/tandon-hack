import { recordCardData } from './record-card-data.js';
import './record-card.css';

export function renderRecordCard(container, example, context = {}) {
  const doc = container.ownerDocument, data = recordCardData(example, context);
  const add = (tag, text, parent = container, className) => {
    const node = doc.createElement(tag); node.textContent = text;
    if (className) node.className = className;
    parent.append(node); return node;
  };
  container.classList.add('record-card'); container.dataset.recordId = example.id;
  const header = add('div', '', container, 'record-card-header');
  add('strong', data.title, header, 'record-issue');
  const badge = add('span', data.label, header, 'record-card-status'); badge.dataset.tone = data.tone;
  add('p', data.timeline.slice(0, 2).map(event => `${event.event}: ${event.date}`).join(' · ') || 'Date not provided', container, 'record-card-dates');
  const more = add('details', '', container); more.dataset.reviewDetail = `entry:${context.sourceKey || ''}:${example.id}`;
  add('summary', 'Details and original record', more);
  const facts = add('dl', '', more, 'record-card-facts');
  const field = (label, text) => { const row = add('div', '', facts); add('dt', label, row); return add('dd', text, row); };
  if (example.explanation) field('What happened', example.explanation);
  const where = field('Where', data.building);
  add('span', data.location, where, 'record-card-location');
  field('Current record status', data.status);
  if (example.severity) field('Agency classification', example.severity);
  const when = field('When', '');
  if (!data.timeline.length) add('p', 'Dates are not provided in this record.', when);
  else {
    const timeline = add('ol', '', when, 'record-card-timeline');
    for (const event of data.timeline) {
      const item = add('li', '', timeline);
      add('strong', event.date, item); add('span', event.event, item);
      if (event.note) add('small', event.note, item);
    }
  }
  field('What this tells you', data.outcome);
  if (data.unknowns.length) field('Dates not available', data.unknowns.join(' '));
  const details = add('details', '', more, 'record-card-original');
  details.dataset.reviewDetail = `record:${context.sourceKey || ''}:${example.id}`;
  add('summary', `Original wording and source · record ${example.id}`, details);
  add('p', example.originalDescription || example.issue || 'Original wording is not available.', details);
  if (example.publishedStatus) add('p', `Published status: ${example.publishedStatus}`, details);
  for (const line of example.dates || []) add('p', line, details);
  for (const [label, value] of Object.entries(example.sourceDetails || {})) if (value) add('p', `${label}: ${value}`, details);
  try {
    const url = new URL(example.sourceUrl);
    if (url.protocol === 'https:' && url.hostname === 'data.cityofnewyork.us') {
      const link = add('a', `Open city record ${example.id} ↗`, more, 'record-card-link');
      link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', `Open city record ${example.id} in a new tab`);
    }
  } catch { /* An unavailable or untrusted URL is not an actionable link. */ }
}
