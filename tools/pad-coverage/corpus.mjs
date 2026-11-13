// Offline PAD address corpus: expands ADR address ranges into individual addresses keyed by borough, five-digit street
// code and display house number, keeping Queens hyphens, suffixes, vanity addresses, street-name aliases (SND local
// groups) and borough distinctions. Pure aggregation over parsed rows; file and network I/O live in audit.mjs.
import { addressType, classifyBin, expandRange, geosearchForms, normalizeStreet, parseSndLine, splitLgcs, addressKey } from './pad.mjs';

/** Street Name Dictionary index: B7SC (boro + sc5 + lgc) -> distinct normalized names. */
export function buildSndIndex(lines) {
  const index = new Map();
  for (const line of lines) {
    const rec = parseSndLine(line);
    if (!rec) continue;
    let names = index.get(rec.b7sc);
    if (!names) index.set(rec.b7sc, (names = []));
    if (!names.includes(rec.name)) names.push(rec.name);
  }
  return index;
}

/** BBL table -> condo billing BBL by unit-lot BBL, as GeoSearch's normalizer uses it for lots 1001-6999. */
export function billingBbl(row) {
  const bbl = `${row.boro}${row.block}${row.lot}`, bill = `${row.billboro}${row.billblock}${row.billlot}`.trim();
  return /^[1-5]\d{9}$/.test(bill) && bill !== bbl ? [bbl, bill] : null;
}

const KIND_BIT = { real: 1, vanity: 2 };

export class AddressCorpus {
  constructor({ snd = new Map(), billing = new Map() } = {}) {
    this.snd = snd; this.billing = billing;
    this.addresses = new Map();     // key -> entry (real and vanity addresses: the denominator)
    this.pseudo = new Map();        // key -> {boro, count} (pseudo-addresses, classified separately)
    this.rowCounts = {};            // boro -> kind -> ADR rows
    this.failures = [];             // {boro, reason, lhnd, hhnd, stname, bin}
    this.failureCounts = {};        // boro -> reason -> rows
    this.shapes = {};               // boro -> range shape -> rows (addressable rows)
    this.rangeFlags = {};           // boro -> flag -> rows
  }
  #bump(table, boro, key, n = 1) { (table[boro] ??= {})[key] = (table[boro][key] || 0) + n; }

  addRow(row) {
    const boro = String(row.boro).trim(), type = addressType(row.addrtype);
    this.#bump(this.rowCounts, boro, type.kind);
    if (type.kind !== 'real' && type.kind !== 'vanity' && type.kind !== 'pseudo') return;
    const expanded = expandRange(row.lhnd, row.lhns, row.hhnd, row.hhns);
    if (expanded.error) {
      this.#bump(this.failureCounts, boro, `${type.kind}:${expanded.error}`);
      if (this.failures.length < 500) this.failures.push({ boro, kind: type.kind, reason: expanded.error, lhnd: row.lhnd.trim(),
        hhnd: row.hhnd.trim(), stname: normalizeStreet(row.stname), bin: row.bin });
      return;
    }
    const sc = `${String(row.scboro).trim() || boro}${row.sc5}`;
    if (type.kind === 'pseudo') {
      for (const hn of expanded.numbers) {
        const key = addressKey(boro, sc, hn), entry = this.pseudo.get(key);
        if (entry) entry.rows++; else this.pseudo.set(key, { boro, sc, hn, stname: normalizeStreet(row.stname), bin: row.bin, rows: 1 });
      }
      return;
    }
    this.#bump(this.shapes, boro, expanded.shape);
    for (const flag of expanded.flags) this.#bump(this.rangeFlags, boro, flag);
    // GeoSearch's normalizer: which house-number forms it would emit for this row, and whether the row's valid local
    // group codes join to at least one street name (an inner join on PAD boro + sc5 + lgc).
    const gs = geosearchForms(row);
    const lgcs = splitLgcs(row.validlgcs);
    const gsStreet = lgcs.some(lgc => this.snd.has(`${boro}${row.sc5}${lgc}`));
    const gsForms = gs.forms ? new Set(gs.forms) : null;
    const bbl = `${row.boro}${row.block}${row.lot}`;
    const stname = normalizeStreet(row.stname);
    for (const hn of expanded.numbers) {
      const key = addressKey(boro, sc, hn);
      let entry = this.addresses.get(key);
      if (!entry) {
        entry = { boro, sc, hn, stname, bins: [], bbls: [], lgcs: [], kinds: 0, rows: 0, ranged: false, flags: [],
          gsForm: false, gsStreet: false, gsDrop: null, zip: String(row.zipcode ?? '').trim() || null };
        this.addresses.set(key, entry);
      }
      entry.rows++;
      entry.kinds |= KIND_BIT[type.kind];
      if (!entry.bins.includes(row.bin)) entry.bins.push(row.bin);
      if (!entry.bbls.includes(bbl)) entry.bbls.push(bbl);
      for (const lgc of lgcs) if (!entry.lgcs.includes(lgc)) entry.lgcs.push(lgc);
      if (!expanded.shape.startsWith('single')) entry.ranged = true;
      for (const flag of expanded.flags) if (!entry.flags.includes(flag)) entry.flags.push(flag);
      if (gsForms?.has(hn)) entry.gsForm = true; else entry.gsDrop ??= gs.dropped || 'form-not-emitted';
      if (gsStreet) entry.gsStreet = true;
    }
  }

  /** Street names under which an address can be written: every SND name of its valid local groups. */
  aliases(entry) {
    const names = new Set([entry.stname]);
    for (const lgc of entry.lgcs) for (const name of this.snd.get(`${entry.sc}${lgc}`) || []) names.add(name);
    return [...names];
  }
}

/** Identity status of one address: a single valid BIN, several distinct valid BINs, or why no BIN is usable. */
export function addressBin(entry) {
  const statuses = entry.bins.map(bin => ({ bin, ...classifyBin(bin, entry.boro) }));
  const usable = [...new Set(statuses.filter(s => s.status === 'valid' || s.status === 'temporary').map(s => s.bin))];
  if (usable.length > 1) return { status: 'multi-bin', bins: usable, appAccepts: true };
  if (usable.length === 1) return { ...statuses.find(s => s.bin === usable[0]), bins: usable };
  const order = ['borough-mismatch', 'placeholder', 'malformed'];
  const worst = statuses.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))[0];
  return { ...worst, bins: [] };
}

/** Footprint availability for a BIN in the bulk index of the app's dataset; >= 50 rows is rejected by the app. */
export function footprintStatus(count) {
  if (!count) return 'none';
  if (count === 1) return 'single';
  return count >= 50 ? 'too-many' : 'multiple';
}

/** Predicted presence in GeoSearch: the row emits this house-number form, a street name joins, and a coordinate exists
 * (a non-placeholder BIN with a footprint centroid, or a tax-lot centroid for the lot or its condo billing lot). */
export function geosearchPrediction(entry, { centroidBins, lotCentroids, billing }) {
  if (!entry.gsForm) return entry.gsDrop === 'form-not-emitted' ? 'not-emitted' : `dropped:${entry.gsDrop}`;
  if (!entry.gsStreet) return 'no-street-name';
  const binPoint = entry.bins.some(bin => !/^[1-5]0{6}$/.test(bin) && centroidBins.has(bin));
  const lotPoint = lotCentroids && entry.bbls.some(bbl => lotCentroids.has(billing.get(bbl) || bbl));
  if (binPoint) return 'indexed';
  if (lotPoint) return 'indexed-lot-point';
  return 'no-coordinate';
}
