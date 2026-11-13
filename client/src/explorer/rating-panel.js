// DOM-only presentation: classification lives in rating.js and remains testable without WebGL.
export function renderRating(container, rating, levels) {
  container.replaceChildren();
  container.hidden = false;
  container.classList.add('review-rating'); container.dataset.rating = rating.code;
  const doc = container.ownerDocument;
  const add = (tag, text, parent = container, className = '') => {
    const element = doc.createElement(tag); element.textContent = text;
    if (className) element.className = className;
    parent.append(element); return element;
  };
  add('div', 'RECORD REVIEW RATING', container, 'rating-eyebrow');
  const heading = add('div', '', container, 'rating-heading');
  add('strong', rating.code, heading, 'rating-code');
  add('span', rating.label, heading, 'rating-label');
  if (rating.retrospective) add('p', 'Historical case · reviewed after the incident.', container, 'rating-history');
  add('p', 'A records-review rating, not a structural safety assessment.', container, 'rating-notice');
  if (!rating.coverage?.complete) add('p', 'Some information is missing or still being checked.', container, 'rating-notice');
  const explanation = add('details', '', container);
  add('summary', 'Why this rating?', explanation);
  const reasons = add('ul', '', explanation, 'rating-reasons');
  for (const reason of (rating.reasons || []).slice(0, 2)) add('li', reason, reasons);
  const coverageDetails = add('details', '', explanation);
  add('summary', 'Coverage & limitations', coverageDetails);
  const caveats = add('div', '', coverageDetails, 'rating-caveats');
  for (const caveat of rating.caveats || []) add('p', caveat, caveats);
  if (rating.reasons?.length > 2) {
    const more = add('details', '', explanation); add('summary', 'More contributing records', more);
    const list = add('ul', '', more);
    for (const reason of rating.reasons.slice(2)) add('li', reason, list);
  }
  const details = add('details', '', explanation);
  add('summary', 'How the six levels work', details);
  const legend = add('ol', '', details, 'rating-legend');
  for (const level of levels) {
    const item = add('li', '', legend); item.dataset.level = level.code;
    add('b', `${level.code} — ${level.label}`, item);
    if (level.description) add('span', level.description, item);
  }
  if (rating.evidence?.length) {
    const sources = add('details', '', explanation);
    add('summary', 'Evidence used for this rating', sources);
    for (const evidence of rating.evidence) {
      try {
        const url = new URL(evidence.url);
        if (url.protocol !== 'https:') continue;
        const p = add('p', '', sources), a = add('a', evidence.label, p);
        a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
        if (evidence.date) add('span', ` · ${evidence.date}`, p);
      } catch { /* Keep unavailable source URLs noninteractive. */ }
    }
  }
}

export function renderNearby(container, nearby) {
  const doc = container.ownerDocument;
  const add = (tag, text, parent = container) => { const e = doc.createElement(tag); e.textContent = text; parent.append(e); return e; };
  const section = add('section', ''); section.className = 'nearby-work';
  add('h3', 'Nearby construction context', section);
  if (!nearby || nearby.status === 'loading') { add('p', 'Checking nearby permit records…', section); return; }
  if (nearby.status !== 'ok') { add('p', 'Nearby permit records are unavailable or incomplete. No absence of work is implied.', section); }
  add('p', 'Nearby permits do not prove active work, a shared wall, unsafe conditions, or the cause of an incident.', section);
  const items = nearby.items || [];
  const details = add('details', '', section);
  add('summary', `${items.length} nearby permit records · within ${nearby.radiusMeters || 100} m`, details);
  if (items.length > 20) add('p', 'Showing the nearest 20 permit records. Source links open the full property query.', details);
  for (const item of items.slice(0, 20)) {
    const row = add('div', '', details); row.className = 'nearby-work-item';
    add('strong', item.address || `Nearby BIN ${item.bin}`, row);
    add('p', `${Math.round(item.distanceMeters)} m from the lookup point · BIN ${item.bin}`, row);
    add('p', `${item.type || 'Work type unavailable'} · ${item.status || 'Status unavailable'}`, row);
    if (item.issuedAt) add('p', `Issued ${item.issuedAt}${item.expiresAt ? ` · Expires ${item.expiresAt}` : ''}`, row);
    try {
      const url = new URL(item.sourceUrl);
      if (url.protocol === 'https:' && url.hostname === 'data.cityofnewyork.us') {
        const a = add('a', 'Official permit source ↗', row); a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      }
    } catch { /* No fabricated source link. */ }
  }
  if (nearby.status === 'ok' && !nearby.items?.length) add('p', 'No matching permits returned within this lookup. This does not establish that no work is occurring.', section);
  if (nearby.retrievedAt) add('p', `Permit lookup retrieved ${new Date(nearby.retrievedAt).toLocaleString('en-US', { timeZone: 'America/New_York' })} (New York time).`, section);
  for (const warning of nearby.caveats || []) add('p', warning, section);
}
