#!/usr/bin/env python3
"""Download the release-matched browser banks, resumably, without extra Python packages."""
import concurrent.futures
import argparse
import hashlib
import json
from pathlib import Path
import re
import time
import urllib.request

RELEASE = 'v0.7.1'
REPO = 'mehmetkeremturkcan/valdrada'
ROOT = Path(__file__).resolve().parents[1] / 'client' / 'public'


def request(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'NYC-Building-Explorer/1.0'}), timeout=90)


def files(bank):
    url = f'https://huggingface.co/api/datasets/{REPO}/tree/{RELEASE}/Content/{bank}?recursive=true&limit=1000'
    while url:
        with request(url) as response:
            yield from (entry for entry in json.load(response) if entry['type'] == 'file')
            match = re.search(r'<([^>]+)>; rel="next"', response.headers.get('Link', ''))
            url = match.group(1) if match else None


def download(entry):
    relative = Path(entry['path']).relative_to('Content')
    target = ROOT / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    expected = entry.get('lfs', {}).get('oid')
    if target.exists() and target.stat().st_size == entry['size']:
        if not expected:
            return 'cached'
        with target.open('rb') as existing:
            if hashlib.file_digest(existing, 'sha256').hexdigest() == expected:
                return 'cached'
    partial = target.with_name(target.name + '.part')
    for attempt in range(4):
        try:
            digest = hashlib.sha256()
            with request(f'https://huggingface.co/datasets/{REPO}/resolve/{RELEASE}/{entry["path"]}') as response, partial.open('wb') as output:
                while block := response.read(1024 * 1024):
                    output.write(block)
                    digest.update(block)
            if partial.stat().st_size != entry['size'] or (expected and digest.hexdigest() != expected):
                raise ValueError(f'Content verification failed: {relative}')
            partial.replace(target)
            return 'downloaded'
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Download pinned city assets. The lightweight viewer only needs tiles.')
    parser.add_argument('--full', action='store_true', help='Also download models and textures for the original simulator')
    args = parser.parse_args()
    banks = ('tiles', 'models', 'textures') if args.full else ('tiles',)
    entries = [entry for bank in banks for entry in files(bank)]
    print(f'{RELEASE}: {len(entries):,} files, {sum(e["size"] for e in entries) / 1e9:.2f} GB. Existing files are verified and reused.', flush=True)
    failures = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        pending = {pool.submit(download, e): e for e in entries}
        for count, future in enumerate(concurrent.futures.as_completed(pending), 1):
            try:
                future.result()
            except Exception as error:
                failures.append(pending[future]['path'])
                print(f'FAILED {failures[-1]}: {error}', flush=True)
            if count % 100 == 0 or count == len(entries):
                print(f'{count:,}/{len(entries):,} files checked', flush=True)
    if failures:
        raise SystemExit(f'{len(failures)} downloads failed. Run this command again to retry.')
    print('All browser assets are ready.', flush=True)
