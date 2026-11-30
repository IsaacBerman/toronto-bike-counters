"""Match U of T building names (uoft_rows.json) to named OpenStreetMap
buildings. Exact names -> uoft_match.json; fuzzy ones -> uoft_fuzzy.json
(review these by hand; rejects go in REJECT in uoft_landmarks.py).

OSM inputs, from the Overpass API:
  osm_campus.json  [bbox:43.650,-79.410,43.675,-79.380] named buildings, out tags center
  osm_utsc.json    [bbox:43.775,-79.200,43.792,-79.180] same, Scarborough campus
"""
import json, re, difflib
rows = [r for r in json.load(open('uoft_rows.json')) if r['section'] == 'Current buildings']
osm = json.load(open('osm_campus.json'))['elements'] + json.load(open('osm_utsc.json'))['elements']
def key_full(s):
    return re.sub(r'[^a-z0-9]', '', re.sub(r'\(.*?\)', '', s.lower()))
def key(s):
    s = re.sub(r'\(.*?\)', '', s.lower()).replace('&', 'and')
    s = re.sub(r'\b(the|building|bldg|of|for|university|toronto|centre|center)\b', ' ', s)
    return re.sub(r'[^a-z0-9]', '', s)
by = {}
names = []
for e in osm:
    for n in {e['tags'].get(k) for k in ('name', 'alt_name', 'old_name', 'official_name', 'short_name')}:
        if n:
            by.setdefault(key_full(n), []).append(e)
            names.append((key(n), n, e))
addr = [r for r in rows if re.match(r'\d', r['name'])]
hit, miss, fuzzy = [], [], []
for r in rows:
    if r in addr:
        continue
    c = by.get(key_full(r['name']))
    if c and len(c) == 1:
        hit.append((r, {'lat': c[0]['center']['lat'], 'lon': c[0]['center']['lon'], 'osm': c[0]['tags'].get('name')}))
        continue
    miss.append(r)
    k = key(r['name'])
    best = max(names, key=lambda t: difflib.SequenceMatcher(None, k, t[0]).ratio())
    sub = [t for t in names if len(k) > 5 and (k in t[0] or t[0] in k) and len(t[0]) > 5]
    if difflib.SequenceMatcher(None, k, best[0]).ratio() >= 0.8 or len({id(t[2]) for t in sub}) == 1:
        b = best if difflib.SequenceMatcher(None, k, best[0]).ratio() >= 0.8 else sub[0]
        fuzzy.append((r, {'lat': b[2]['center']['lat'], 'lon': b[2]['center']['lon'], 'osm': b[1]}))
        print(f"  {r['name'][:50]:50} -> {b[1]}")
json.dump({'addr': addr, 'hit': hit, 'miss': miss}, open('uoft_match.json', 'w'))
json.dump(fuzzy, open('uoft_fuzzy.json', 'w'))
print(len(addr), 'by address,', len(hit), 'exact,', len(fuzzy), 'fuzzy to review')
