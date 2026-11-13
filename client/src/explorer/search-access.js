// Demo-only browser allowance. This is intentionally not a paid entitlement:
// local storage can be cleared or changed, and no purchase is trusted here.
export const FREE_SEARCH_LIMIT = 5;
export const SEARCH_STORAGE_KEY = 'sign-nyc:building-searches:v1';
const validBin = value => typeof value === 'string' && /^[1-5]\d{6}$/.test(value);

export function buildingPricingUrl(bin) {
  const returnTo = validBin(bin) ? `/?view=records&bin=${encodeURIComponent(bin)}` : '/';
  return `/?${new URLSearchParams({ view: 'pricing', returnTo })}`;
}

/** Storage and navigation are injected so accounting can be tested without a browser. */
export function createSearchAccess({ storage = null, navigate = () => {}, limit = FREE_SEARCH_LIMIT } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError('Use a positive search limit.');
  let memory = new Set(), bonus = 0, storageAvailable = Boolean(storage);
  function read() {
    if (!storageAvailable) return new Set(memory);
    try {
      const raw = storage.getItem(SEARCH_STORAGE_KEY);
      if (!raw) return new Set(memory);
      const value = JSON.parse(raw);
      if (value?.version !== 1 || !Array.isArray(value.bins) || value.bins.length > 10000 || value.bins.some(bin => !validBin(bin))) return new Set(memory);
      if (!Number.isSafeInteger(value.bonus ?? 0) || (value.bonus ?? 0) < 0 || (value.bonus ?? 0) > 100000) return new Set(memory);
      // Never let a failed previous write forget selections in this tab.
      memory = new Set([...memory, ...value.bins]);
      bonus = Math.max(bonus, value.bonus || 0);
      return new Set(memory);
    } catch {
      storageAvailable = false;
      return new Set(memory);
    }
  }
  function usage(bins = read()) {
    return { used: bins.size, limit: limit + bonus, freeLimit: limit, bonusSearches: bonus, remaining: Math.max(0, limit + bonus - bins.size), storageAvailable, persistence: storageAvailable ? 'browser' : 'session', demo: true };
  }
  function persist(bins) {
    memory = bins;
    if (storageAvailable) {
      try { storage.setItem(SEARCH_STORAGE_KEY, JSON.stringify({ version: 1, bins: [...bins], bonus })); }
      catch { storageAvailable = false; }
    }
  }
  function authorize(value) {
    const bin = String(value ?? '');
    const bins = read();
    if (!validBin(bin)) return { allowed: false, reason: 'unverified-bin', counted: false, usage: usage(bins) };
    if (bins.has(bin)) return { allowed: true, reason: 'previous-search', counted: false, usage: usage(bins) };
    if (bins.size >= limit + bonus) {
      const href = buildingPricingUrl(bin);
      try { navigate(href); } catch { /* The caller still receives a usable pricing link. */ }
      return { allowed: false, reason: 'allowance-used', counted: false, href, usage: usage(bins) };
    }
    bins.add(bin); persist(bins);
    return { allowed: true, reason: 'free-search', counted: true, usage: usage(bins) };
  }
  function grantDemoSearches() {
    const bins = read();
    bonus = Math.min(100000, bonus + FREE_SEARCH_LIMIT);
    persist(bins);
    return usage(bins);
  }
  return { authorize, getUsage: usage, grantDemoSearches };
}

let browserAccess;
export function browserSearchAccess() {
  if (typeof window === 'undefined') return null;
  if (!browserAccess) {
    let storage = null;
    try { storage = window.localStorage; } catch { /* Private/blocked storage uses this tab's session. */ }
    browserAccess = createSearchAccess({ storage, navigate: href => window.location.assign(href) });
  }
  return browserAccess;
}

export function getSearchUsage() {
  return browserSearchAccess()?.getUsage() || { used: 0, limit: FREE_SEARCH_LIMIT, freeLimit: FREE_SEARCH_LIMIT, bonusSearches: 0, remaining: FREE_SEARCH_LIMIT, storageAvailable: false, persistence: 'session', demo: true };
}

// Explicitly simulated: no checkout, charge, subscription, or paid access claim.
export function grantDemoSearches() {
  return browserSearchAccess()?.grantDemoSearches() || getSearchUsage();
}
