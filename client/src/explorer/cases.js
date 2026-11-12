import { DATASET_VERSION } from './records.js';
import { project } from '../shared/geo.js';

// Curated, retrospective case. The geometry match is checked by test:explorer against the official footprint.
export const FLATBUSH_CASE = {
  id: 'flatbush-1321', address: '1321 Flatbush Avenue', borough: 'Brooklyn',
  bin: '3120364', bbl: '3052110073',
  modelId: `${DATASET_VERSION}:2_31:130`,
  longitude: -73.953841, latitude: 40.638989,
  reportedViolations: 98, checkedDate: '2026-11-12', incidentDate: '2026-11-11',
  // Official NYC Building Footprints (5zhs-2jue), queried by BIN on 2026-11-12.
  officialFootprint: [
    [-73.953728773017, 40.638970275097], [-73.953921969657, 40.638959552747],
    [-73.953967518947, 40.639005166964], [-73.953733352507, 40.639018162934],
  ],
  sources: [
    { label: 'NYC address record · BIN & BBL', url: 'https://geosearch.planninglabs.nyc/v2/search?text=1321%20Flatbush%20Avenue%20Brooklyn' },
    { label: 'NYC official building footprint', url: "https://data.cityofnewyork.us/resource/5zhs-2jue.json?bin=3120364" },
    { label: '98 violations · reporting', url: 'https://www.newsbreak.com/the-mirror-us-1900780/5003277651043-brooklyn-building-had-11-violations-in-2026-before-tragic-collapse-killed-8-docs-show' },
    { label: 'CBS · adjacent construction site', url: 'https://www.cbsnews.com/newyork/news/brooklyn-building-collapse-construction/' },
    { label: 'NYT · coverage supplied by you', url: 'https://www.nytimes.com/live/2026/11/11/nyregion/building-collapse-nyc-brooklyn' },
  ],
};

export function caseForBuilding(record) {
  if (record.id !== FLATBUSH_CASE.modelId) return null;
  // Fail closed on geometry/version drift. Never attach by nearest address/centroid alone.
  const official = FLATBUSH_CASE.officialFootprint.map(([lon, lat]) => project(lon, lat));
  if (record.footprint.length !== official.length ||
      !official.every(p => record.footprint.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.5))) return null;
  return FLATBUSH_CASE;
}
