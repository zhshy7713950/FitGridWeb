"""Read-only public-source evidence capture; no application/database access."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import io
import json
import urllib.request
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parent
CODES = ['399971', '000991', '399975', '000990', '000015', '930902',
         'H30269', '931152', '930633', '932315', '931052', '930782',
         '931521', '000698', '000510']


def capture(code):
    url = ('https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/'
           f'indices/detail/files/zh_CN/{code}factsheet.pdf')
    result = {'indexCode': code, 'url': url,
              'capturedAt': datetime.now(timezone.utc).isoformat()}
    try:
        request = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(request, timeout=30) as response:
            data = response.read()
            result['httpStatus'] = response.status
        if not data.startswith(b'%PDF'):
            raise ValueError('Response is not a PDF')
        text = '\n'.join(page.extract_text() or '' for page in PdfReader(io.BytesIO(data)).pages)
        (ROOT / 'raw' / f'{code}.pdf').write_bytes(data)
        (ROOT / 'raw' / f'{code}.txt').write_text(text, encoding='utf-8')
        result.update(sha256=hashlib.sha256(data).hexdigest(), bytes=len(data),
                      file=f'raw/{code}.pdf', textFile=f'raw/{code}.txt')
    except Exception as exc:
        result['error'] = f'{type(exc).__name__}: {exc}'
    return result


if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=3) as executor:
        manifest = list(executor.map(capture, CODES))
    (ROOT / 'factsheet-manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    for item in manifest:
        print(item['indexCode'], item.get('error') or f"OK {item['bytes']} bytes")
