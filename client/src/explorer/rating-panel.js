// Ratings remain internal review signals. The visible profile leads with the
// plain-language summary and violation entries, rather than a letter grade.
export function renderRating(container, rating) {
  container.replaceChildren();
  container.hidden = true;
  container.dataset.rating = rating.code;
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
