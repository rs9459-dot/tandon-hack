import * as defaultApi from './nyc-api.js';
import { interiorPoint, officialInteriorPoint, matchFootprints } from './identity.js';
import { unproject } from '../shared/geo.js';
import { browserSearchAccess } from './search-access.js';

// Each selection owns its requests. Even APIs that finish after abort cannot
// publish a previous building's records into the current profile.
export function createBuildingConnection({ onState, onIdentity = () => {}, api = defaultApi, nearby = null, access = browserSearchAccess() }) {
  let generation = 0, controller = null, last = null, active = null;
  let state = { status: 'idle', identity: null, records: null };
  const publish = next => { state = { ...state, ...next }; onState(state); };
  function begin() {
    controller?.abort(); controller = new AbortController();
    const id = ++generation;
    state = { status: 'loading', identity: null, records: null, message: '' };
    onState(state);
    return active = { signal: controller.signal, current: () => id === generation && !controller.signal.aborted };
  }
  // Older pages belong to the selection (and record snapshot) that requested them: a new selection, clear or refresh
  // starts a new request, so a late page is dropped instead of being appended to another building's records.
  function updateSection(key, patch) {
    const sections = state.records.sections.map(section => section.key === key ? { ...section, ...patch(section) } : section);
    publish({ records: { ...state.records, sections } });
  }
  async function loadMoreRecords(key) {
    const request = active, snapshot = state.records;
    if (!request?.current() || !snapshot || !api.getRecordPage) return;
    const section = snapshot.sections?.find(item => item.key === key);
    if (!section || section.status !== 'ok' || section.paging?.loading || section.paging?.exhausted || section.records.length >= section.total) return;
    updateSection(key, () => ({ paging: { ...section.paging, loading: true, error: null } }));
    try {
      const page = await api.getRecordPage(key, snapshot.bin, { offset: section.records.length, signal: request.signal });
      if (!request.current() || state.records?.retrievedAt !== snapshot.retrievedAt) return;
      if (page?.key !== key || String(page?.bin) !== String(snapshot.bin) || !Array.isArray(page.records)) throw new Error('Records belong to a different source or building');
      updateSection(key, current => {
        const seen = new Set(current.records.map(record => record.id));
        const added = page.records.filter(record => !seen.has(record.id));
        const records = [...current.records, ...added];
        // A short page means the source has no more rows at this position; if that happens before the grouped total
        // is reached, the feed changed after the count was taken and a refresh is needed for a complete listing.
        const exhausted = page.records.length < page.limit || added.length === 0;
        return { records, previewTruncated: records.length < current.total,
          paging: { loading: false, error: null, exhausted, added: added.length, shifted: exhausted && records.length < current.total } };
      });
    } catch (error) {
      if (!request.current() || state.records?.retrievedAt !== snapshot.retrievedAt) return;
      updateSection(key, current => ({ paging: { ...current.paging, loading: false,
        error: error?.code === 'RATE_LIMITED' ? 'NYC data service is busy. Wait a moment, then retry.' : 'Older records could not be loaded. Retry to continue.' } }));
    }
  }
  async function loadRecords(identity, request, { force = false } = {}) {
    if (!request.current()) return;
    // Count only a verified BIN, before exposing it to automatic GPT review or
    // loading agency/nearby records. Reopening the same BIN costs no new search.
    const allowance = access?.authorize(identity.bin);
    if (allowance && !allowance.allowed) {
      publish({ status: 'access-required', identity: null, records: null, loadingRecords: false,
        access: allowance, message: allowance.href ? 'Your available demo building searches are used. Open the pricing page to continue.' : 'A verified NYC building identifier is required.' });
      controller?.abort();
      return;
    }
    publish({ status: 'matched', identity, loadingRecords: true });
    onIdentity(identity);
    if (nearby) void loadNearby(identity, request, force);
    try {
      const records = await api.getBuildingRecords(identity.bin, { signal: request.signal, force: force === true });
      if (request.current()) {
        if (String(records?.bin) !== String(identity.bin)) throw new Error('Records belong to a different building');
        publish({ records, loadingRecords: false });
      }
    } catch (error) {
      if (request.current()) publish({ loadingRecords: false, message: 'Records could not be retrieved. Try again.', recordsError: true });
    }
  }
  async function loadNearby(identity, request, force) {
    publish({ adjacency: { bin: identity.bin, status: 'loading', items: [] } });
    try {
      let longitude = identity.lon, latitude = identity.lat;
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
        let point = officialInteriorPoint(identity);
        if (!point && api.getFootprintsByBin) {
          const footprints = await api.getFootprintsByBin(identity.bin, { signal: request.signal });
          if (!request.current()) return;
          if (footprints.length === 1) point = officialInteriorPoint(footprints[0]);
        }
        if (!point) throw new Error('A unique lookup location is unavailable.');
        [longitude, latitude] = unproject(...point);
      }
      const adjacency = await nearby({ bin: identity.bin, longitude, latitude }, { signal: request.signal, force });
      if (!request.current()) return;
      if (String(adjacency.bin) !== String(identity.bin)) throw new Error('Nearby lookup belongs to another property.');
      publish({ adjacency });
    } catch (error) {
      if (request.current()) publish({ adjacency: { bin: identity.bin, status: 'error', items: [], caveats: [error.message] } });
    }
  }
  async function selectModel(record, options = {}) {
    last = { kind: 'model', record, options };
    const request = begin();
    try {
      let official = options.official;
      // Search navigation is not proof that the selected geometry is this BIN.
      if (official && matchFootprints(record, [official]).status !== 'matched') {
        publish({ status: 'unmatched', message: 'The searched address does not reliably match this model footprint. Records have not been attached.' });
        return;
      }
      if (!official) {
        const point = interiorPoint(record);
        if (!point) { publish({ status: 'unmatched', message: 'This model footprint could not be matched to an official building.' }); return; }
        const [lon, lat] = unproject(...point);
        const footprints = await api.getFootprintsAt(lon, lat, { signal: request.signal });
        if (!request.current()) return;
        const match = matchFootprints(record, footprints);
        if (match.status !== 'matched') {
          publish({ status: 'unmatched', message: match.status === 'ambiguous'
            ? 'Several official footprints match this model. Records have not been attached.'
            : 'No reliable official footprint match was found. This model may differ from current NYC records.' });
          return;
        }
        official = match.footprint;
      }
      if (!request.current()) return;
      const identity = { ...official, label: options.label || `NYC building ${official.bin}`, modelMatched: true };
      // Address is cosmetic; records can load even when reverse geocoding fails.
      void loadRecords(identity, request, options);
      if (request.current() && !options.label && api.resolveAddress) {
        try {
          const point = interiorPoint(record), [lon, lat] = unproject(...point);
          const address = await api.resolveAddress(official.bin, lon, lat, { signal: request.signal });
          if (request.current() && address?.bin === official.bin) {
            const updated = { ...state.identity, label: address.label };
            publish({ identity: updated }); onIdentity(updated);
          }
        } catch { /* A validated BIN remains useful without an address label. */ }
      }
    } catch (error) {
      if (request.current()) publish({ status: 'error', message: 'NYC building lookup is unavailable. Check your connection and retry.' });
    }
  }
  function connectIdentity(identity, options = {}) {
    last = { kind: 'identity', identity, options };
    if (!/^[1-5]\d{6}$/.test(String(identity?.bin || ''))) {
      begin();
      publish({ status: 'unmatched', message: 'This address has no verified NYC building identifier. Building records have not been attached.' });
      return Promise.resolve();
    }
    return loadRecords({ ...identity, modelMatched: false }, begin(), options);
  }
  function clear() {
    controller?.abort(); generation++; last = null;
    state = { status: 'idle', identity: null, records: null }; onState(state);
  }
  function retry() {
    // An explicit user refresh must reach the source instead of serving the
    // five-minute record cache. The validated building identity stays the same.
    if (last?.kind === 'model') return selectModel(last.record, { ...last.options, force: true });
    if (last?.kind === 'identity') return connectIdentity(last.identity, { ...last.options, force: true });
  }
  return { selectModel, connectIdentity, clear, retry, refresh: retry, loadMoreRecords, get state() { return state; } };
}
