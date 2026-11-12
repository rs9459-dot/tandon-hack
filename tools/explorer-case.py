#!/usr/bin/env python3
"""Refresh only the explicitly scoped Flatbush case from official NYC records."""
import json
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
import urllib.request
import urllib.parse

ROOT = Path(__file__).resolve().parents[1]
params = {'$where': "bin='3120364'", '$limit': '5000', '$order': 'violationid'}
url = 'https://data.cityofnewyork.us/resource/wvxf-dwi5.json?' + urllib.parse.urlencode(params)
with urllib.request.urlopen(url, timeout=90) as response:
    rows = json.load(response)
assert rows and len(rows) < 5000, 'Empty or truncated response; snapshot was not changed'
assert all(r.get('bin') == '3120364' and r.get('bbl') == '3052110073' for r in rows), 'Identity mismatch'
assert len({r['violationid'] for r in rows}) == len(rows), 'Duplicate violations'
assert all(r.get('housenumber') == '1321' and r.get('streetname') == 'FLATBUSH AVENUE' and r.get('boro') == 'BROOKLYN' for r in rows), 'Address mismatch'
keys = ('violationid', 'class', 'inspectiondate', 'approveddate', 'novdescription', 'currentstatus', 'currentstatusdate', 'violationstatus')
snapshot = {
    'bin': '3120364', 'bbl': '3052110073', 'address': '1321 FLATBUSH AVENUE, BROOKLYN',
    'retrievedAt': datetime.now(ZoneInfo('America/New_York')).isoformat(),
    'source': url, 'dataset': 'wvxf-dwi5',
    'total': len(rows),
    'open': sum(r.get('violationstatus') == 'Open' for r in rows),
    'closed': sum(r.get('violationstatus') == 'Close' for r in rows),
    'records': [{key: r.get(key) for key in keys} for r in rows],
}
destination = ROOT / 'client' / 'src' / 'explorer' / 'flatbush-hpd.json'
destination.write_text(json.dumps(snapshot, indent=2) + '\n')
print(f'Updated {destination}: {snapshot["open"]} open, {snapshot["closed"]} closed; BIN {snapshot["bin"]}')
