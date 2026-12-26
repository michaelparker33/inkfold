"""Import an authorized list of books or direct chapter images into the local cache."""
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
CACHE = Path(os.environ.get('INKFOLD_CACHE', ROOT / 'cache'))
NUMBER = r'[0-9]+(?:\.[0-9]+)?'


def save(dest, value):
    dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', dir=dest.parent, delete=False) as stream:
        json.dump(value, stream, separators=(',', ':'))
    os.replace(stream.name, dest)


def source_url(url):
    if not isinstance(url, str) or len(url) > 4096:
        return False
    parsed = urlsplit(url)
    return (parsed.scheme == 'https' and
            re.fullmatch(r'[a-zA-Z0-9-]+\.mangakatana\.com', parsed.netloc)
            and not parsed.query and not parsed.fragment)


def complete(group, number):
    folder = CACHE / 'chapters' / group / number
    index = folder / 'index.json'
    if not index.is_file():
        return False
    try:
        record = json.loads(index.read_text())
        urls = record.get('urls') if isinstance(record, dict) else record
        if not isinstance(urls, list) or not urls:
            return False
        for i, url in enumerate(urls, 1):
            file = folder / str(i).zfill(4)
            if url != f'/local/page/{group}/{number}/{i}' or not file.is_file() or file.stat().st_size < 32:
                return False
        return True
    except (OSError, ValueError):
        return False


def import_rows(rows):
    with (ROOT / 'public/manga/catalog').open() as f:
        ids = {r[0] for r in json.load(f)}
    out = {'books': 0, 'chapters': 0, 'pages': 0, 'issues': []}
    for path, status, truncated, data in rows:
        if not re.fullmatch(r'(book/[0-9]+|pages/[0-9]+B/'+NUMBER+')', path):
            out['issues'].append(['unrecognized path', 'ignored'])
            continue
        if status != 200 or truncated:
            out['issues'].append([path, status, 'truncated' if truncated else 'unavailable'])
            continue
        try:
            value = json.loads(data) if isinstance(data, str) else data
            if path.startswith('book/'):
                book = path.split('/')[1]
                if book not in ids:
                    raise ValueError()
                obj = {}
                for key in ['B', 'A']:
                    if key == 'A' and key not in value:
                        continue
                    nums = value[key]['nums']
                    if not isinstance(nums, list) or not nums or not all(re.fullmatch(NUMBER, n) for n in nums):
                        raise ValueError()
                    obj[key] = {k: value[key][k] for k in ['nums','labels','language'] if k in value[key]}
                kept_local = False
                for directory in (CACHE / 'chapters' / (book+'B')).glob('*'):
                    if re.fullmatch(NUMBER, directory.name) and directory.name not in obj['B']['nums'] and complete(book+'B', directory.name):
                        obj['B']['nums'].append(directory.name)
                        kept_local = True
                if kept_local:
                    obj['B']['nums'].sort(key=float)
                save(CACHE / 'books' / (book+'.json'), obj)
                out['books'] += 1
                continue
            _, group, number = path.split('/')
            if group[:-1] not in ids:
                raise ValueError()
            urls = value.get('urls') if isinstance(value, dict) else value
            if not isinstance(urls, list) or not 0 < len(urls) <= 2000:
                raise ValueError()
            if not all(source_url(u) for u in urls):
                out['issues'].append([path,'requires reader'])
                continue
            if complete(group, number):
                continue
            save(CACHE / '.incoming/pages' / (group+'--'+number+'.json'), urls)
            out['chapters'] += 1
            out['pages'] += len(urls)
        except (KeyError, ValueError, TypeError):
            out['issues'].append([path, 'invalid listing'])
    return out


if __name__ == '__main__':
    if len(sys.argv) > 1:
        raw = Path(sys.argv[1]).read_text().strip()
        if raw.startswith('<untrusted_tool_result'):
            raw = raw[raw.index('{'):raw.rindex('}')+1]
        blob = json.loads(raw)
    else:
        blob = json.load(sys.stdin)
    if isinstance(blob, dict):
        blob = blob.get('result', blob.get('value'))
    print(json.dumps(import_rows(blob)))
