"""Collect facts (name, address, year completed, status, type) from ACO
Toronto's TOBuilt pages, politely: four workers, one second between each
worker's requests. Resumable: skips IDs already in tobuilt.jsonl."""
import json, os, time, urllib.request, concurrent.futures as cf, threading
import re, html
def parse(s):
    t = re.sub(r'<script.*?</script>|<style.*?</style>', '', s, flags=re.S)
    t = html.unescape(re.sub(r'<[^>]+>', '\n', t))
    L = [l.strip() for l in t.split('\n') if l.strip()]
    def after(label):
        for i, l in enumerate(L):
            if l == label and i + 1 < len(L):
                return L[i + 1]
        return None
    out = {}
    if 'Name & Location:' in L:
        i = L.index('Name & Location:')
        out['name'] = L[i + 1]
        out['address'] = L[i + 2] if i + 2 < len(L) else None
        out['city'] = L[i + 3] if i + 3 < len(L) else None
    out['year'] = after('Year Completed:')
    out['status'] = after('Status:')
    out['demolished'] = after('Year Demolished:') or after('Demolished:')
    out['type'] = after('Building Type:')
    return out
MAX_ID = 19200
OUT = 'tobuilt.jsonl'
done = set()
if os.path.exists(OUT):
    for line in open(OUT):
        try: done.add(json.loads(line)['id'])
        except Exception: pass
lock = threading.Lock()
fh = open(OUT, 'a')
def get(i):
    u = f'https://www.acotoronto.ca/building.php?ID={i}'
    for attempt in range(3):
        try:
            s = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'building-age-map/1.0 (polite; one request per second)'}), timeout=60).read().decode('utf-8', 'replace')
            d = parse(s); d['id'] = i
            with lock:
                fh.write(json.dumps(d) + '\n'); fh.flush()
            time.sleep(1)
            return 1
        except Exception:
            time.sleep(5 * (attempt + 1))
    return 0
ids = [i for i in range(1, MAX_ID + 1) if i not in done]
print(len(ids), 'to fetch', flush=True)
n = 0
with cf.ThreadPoolExecutor(4) as ex:
    for r in ex.map(get, ids):
        n += 1
        if n % 1000 == 0: print(n, flush=True)
print('finished', flush=True)
