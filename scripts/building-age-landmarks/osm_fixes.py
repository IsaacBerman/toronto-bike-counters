"""Fixes from OpenStreetMap for places the City's 3D Massing gets wrong.

Writes osm_fixes.json (put it in the build's input folder):

- replace: sites rebuilt since the massing was last traced. Their OSM
  building parts (with heights from height or building:levels) replace the
  massing parts they cover. Mirvish Village: the 2025 massing still has the
  Honest Ed's-era outlines, under 30 m; the towers are up to 26 storeys.
- clear: construction sites. The massing parts they cover are gone.
- stations: TTC rapid transit station buildings (Lines 1, 2, 4, 5, 6) with
  their opening year from Wikidata, matched to OSM station buildings by name
  within 400 m of the Wikidata point. Station buildings the massing leaves
  out are added from OSM.

Usage: python osm_fixes.py OUT_DIR
OSM data © OpenStreetMap contributors (ODbL); Wikidata CC0.
"""
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request

OVERPASS = 'https://overpass-api.de/api/interpreter'
WIKIDATA = 'https://query.wikidata.org/sparql'
UA = 'building-age-map/1.0'
BBOX = '43.58,-79.64,43.86,-79.11'
STOREY = 3.2  # metres per storey where OSM gives only levels

# Building parts of each rebuilt site, by OSM way id.
REPLACE = {
    'Mirvish Village': list(range(1099470440, 1099470452)) + list(range(1099471437, 1099471453))
    + list(range(1099472426, 1099472435)) + list(range(1292219052, 1292219060))
    + list(range(1292220785, 1292220790)),
    # Bloor and Dufferin: the new Bloor Collegiate (opened 2025) on the old
    # Brockton site, and the 12-storey building on the old Bloor CI site.
    # The massing still has both old schools.
    'Bloor and Dufferin': [1383203515, 1462722728],
}
# Construction sites: the massing parts they cover are torn down, so the
# build drops them. Kent School's south wing at Bloor and Dufferin.
CLEAR = {
    'Bloor and Dufferin': [1575665158],
}


def overpass(q):
    for attempt in range(6):
        try:
            req = urllib.request.Request(OVERPASS, data=urllib.parse.urlencode({'data': q}).encode(),
                                         headers={'User-Agent': UA})
            return json.load(urllib.request.urlopen(req, timeout=300))['elements']
        except Exception as e:  # Overpass is often busy
            print('overpass retry', attempt, e, file=sys.stderr)
            time.sleep(20 * (attempt + 1))
    raise SystemExit('Overpass unavailable')


def height(tags):
    try:
        return float(re.match(r'[\d.]+', tags['height']).group())
    except (KeyError, AttributeError, ValueError):
        pass
    try:
        return float(tags['building:levels']) * STOREY
    except (KeyError, ValueError):
        return 0.0


def ring(e):
    return [[p['lon'], p['lat']] for p in e.get('geometry', [])]


def norm(name):
    n = name.lower().replace('–', '-')
    n = re.sub(r'\b(subway|station|stn|ttc|lrt)\b', ' ', n)
    n = re.sub(r'[^a-z0-9 ]', ' ', n)
    return ' '.join(n.split())


def dist_m(a, b):
    dx = (a[0] - b[0]) * 111320 * math.cos(math.radians(a[1]))
    dy = (a[1] - b[1]) * 110540
    return math.hypot(dx, dy)


def main(out_dir):
    out = {'replace': [], 'clear': [], 'stations': []}
    for name, ids in REPLACE.items():
        els = overpass(f'[out:json][timeout:120];way(id:{",".join(map(str, ids))});out geom tags;')
        parts = [{'coords': ring(e), 'h': height(e['tags'])} for e in els if len(ring(e)) >= 4]
        print(name, len(parts), 'parts', file=sys.stderr)
        out['replace'].append({'name': name, 'parts': parts})
    for name, ids in CLEAR.items():
        els = overpass(f'[out:json][timeout:120];way(id:{",".join(map(str, ids))});out geom tags;')
        out['clear'].append({'name': name, 'parts': [ring(e) for e in els if len(ring(e)) >= 4]})

    q = open(os.path.join(os.path.dirname(__file__), 'ttc_stations.rq')).read()
    url = WIKIDATA + '?' + urllib.parse.urlencode({'query': q, 'format': 'json'})
    rows = json.load(urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=120))
    stations = {}
    for b in rows['results']['bindings']:
        line = b['lineLabel']['value']
        # Line 3 closed in 2023; streetcar routes are stops, not buildings.
        if not line.startswith('Line ') or line.startswith('Line 3') or 'open' not in b or 'coord' not in b:
            continue
        qid = b['s']['value'].rsplit('/', 1)[1]
        lon, lat = map(float, re.findall(r'-?[\d.]+', b['coord']['value']))
        stations[qid] = {'name': b['sLabel']['value'], 'year': int(b['open']['value'][:4]), 'pt': (lon, lat)}

    els = overpass(f'[out:json][timeout:200];(way["building"="train_station"]({BBOX});'
                   f'way["building"]["railway"="station"]({BBOX});way["building"]["public_transport"="station"]({BBOX});'
                   f'way["building"]["name"~"Station"]({BBOX}););out geom tags;')
    seen = set()
    for e in els:
        name = e['tags'].get('name', '')
        # Bus terminals and later entrances can be newer than the station.
        if not name or e['id'] in seen or re.search(r'bus terminal|pumping|fire|police|ems|go\b', name, re.I):
            continue
        r = ring(e)
        if len(r) < 4:
            continue
        c = (sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r))
        n = norm(re.sub(r'(-|\s)(north|south|east|west|second|main)?\s*entrance.*$', '', name, flags=re.I))
        best = None
        for qid, s in stations.items():
            if norm(s['name']) == n and dist_m(c, s['pt']) < 400:
                best = (qid, s)
        # Union is the 1927 railway station, dated by hand.
        if not best or best[1]['name'] == 'Union':
            continue
        seen.add(e['id'])
        qid, s = best
        label = s['name'] if s['name'].lower().endswith('station') else s['name'] + ' station'
        out['stations'].append({'name': label, 'qid': qid, 'year': s['year'],
                                'coords': r, 'h': height(e['tags']), 'osm': e['id']})
    print('station buildings matched', len(out['stations']), 'of', len(stations), 'stations', file=sys.stderr)
    json.dump(out, open(os.path.join(out_dir, 'osm_fixes.json'), 'w'))


if __name__ == '__main__':
    main(sys.argv[1])
