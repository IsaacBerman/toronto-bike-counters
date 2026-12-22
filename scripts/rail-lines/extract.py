"""Step 2 of the rail-line build (see build.mjs): pulls each city's rail lines
out of Geofabrik's OpenStreetMap extracts.

For every city it picks the smallest Geofabrik region that holds the city's
whole area (plus margin), downloads each region once, keeps the railway ways,
and writes one raw file per city: {"s": [...], "t": [...], "r": [...]} with
each line a list of [lng, lat]. Downloads go to a work folder and are deleted
after use. Cities that already have a raw file are skipped, so a run that
stops can be restarted.

    python3 -m venv osmenv && osmenv/bin/pip install osmium
    osmenv/bin/python scripts/rail-lines/extract.py cities.json WORK_DIR [--plan]

Needs the Geofabrik index (https://download.geofabrik.de/index-v1.json) saved
as WORK_DIR/geofabrik-index.json.
"""
import json
import os
import subprocess
import sys
import urllib.request

import osmium

# Kept OSM railway=* values, and the group each goes in: rapid transit,
# streetcar/tram, mainline rail. Sidings, yards and spurs (any service=*) and
# industrial, military, heritage and test track are left out.
KIND = {
    'subway': 's', 'light_rail': 's', 'monorail': 's',
    'tram': 't',
    'rail': 'r', 'narrow_gauge': 'r',
}
SKIP_USAGE = {'industrial', 'military', 'tourism', 'test'}
PAD = 0.1  # share of the city's box added on each side
USER_AGENT = 'observingthecity.ca rail-lines build script'


def padded(bbox):
    min_lng, min_lat, max_lng, max_lat = bbox
    px = (max_lng - min_lng) * PAD
    py = (max_lat - min_lat) * PAD
    return (min_lng - px, min_lat - py, max_lng + px, max_lat + py)


def in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def polygons(geometry):
    if geometry['type'] == 'Polygon':
        return [geometry['coordinates']]
    return geometry['coordinates']


def contains(geometry, x, y):
    for poly in polygons(geometry):
        if in_ring(x, y, poly[0]) and not any(in_ring(x, y, hole) for hole in poly[1:]):
            return True
    return False


def area(geometry):
    total = 0.0
    for poly in polygons(geometry):
        ring = poly[0]
        s = 0.0
        for i in range(len(ring) - 1):
            s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
        total += abs(s) / 2
    return total


def plan(cities, index):
    """{extract id: (pbf url, [cities])}. Each corner of a city's box goes to
    the smallest region holding it, so a city on a border is built from two
    small regions (Detroit: Michigan and Ontario) instead of one huge one."""
    regions = []
    for f in index['features']:
        p = f['properties']
        if f.get('geometry') and p.get('urls', {}).get('pbf'):
            regions.append((area(f['geometry']), p['id'], p['urls']['pbf'], f['geometry']))
    regions.sort()
    out = {}
    for city in cities:
        box = padded(city['bbox'])
        corners = [(box[0], box[1]), (box[0], box[3]), (box[2], box[1]), (box[2], box[3])]
        corners.append(((box[0] + box[2]) / 2, (box[1] + box[3]) / 2))
        chosen = set()
        for x, y in corners:
            for _, rid, url, geom in regions:
                if contains(geom, x, y):
                    chosen.add((rid, url))
                    break
            # A corner out at sea is in no region; the others cover the land.
        if not chosen:
            print(f'no region holds {city["slug"]}', file=sys.stderr)
        for rid, url in chosen:
            out.setdefault(rid, (url, []))[1].append(city)
    return out


def size_of(url):
    req = urllib.request.Request(url, method='HEAD', headers={'User-Agent': USER_AGENT})
    with urllib.request.urlopen(req) as res:
        return int(res.headers.get('Content-Length', 0))


def extract(path, cities):
    """Rail lines for each city from one .osm.pbf, in two passes: the rail
    ways and their node ids, then just those nodes' locations (so memory stays
    small even for a big region)."""
    ways = []
    node_ids = set()
    for w in osmium.FileProcessor(path, osmium.osm.WAY).with_filter(osmium.filter.KeyFilter('railway')):
        kind = KIND.get(w.tags.get('railway'))
        if not kind or 'service' in w.tags or w.tags.get('usage') in SKIP_USAGE:
            continue
        refs = [n.ref for n in w.nodes]
        if len(refs) < 2:
            continue
        ways.append((kind, refs))
        node_ids.update(refs)

    where = {}
    if node_ids:
        for n in osmium.FileProcessor(path, osmium.osm.NODE).with_filter(osmium.filter.IdFilter(node_ids)):
            where[n.id] = (round(n.location.lon, 6), round(n.location.lat, 6))

    boxes = [(c['slug'], padded(c['bbox'])) for c in cities]
    result = {c['slug']: {'s': [], 't': [], 'r': []} for c in cities}
    for kind, refs in ways:
        pts = [where[r] for r in refs if r in where]
        if len(pts) < 2:
            continue
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        wx0, wx1, wy0, wy1 = min(xs), max(xs), min(ys), max(ys)
        for slug, (x0, y0, x1, y1) in boxes:
            if wx1 >= x0 and wx0 <= x1 and wy1 >= y0 and wy0 <= y1:
                result[slug][kind].append([list(p) for p in pts])
    return result


def merge_finished(regions, parts_dir, raw_dir):
    """Writes the raw file for every city whose regions are all done. A way
    in two regions' files (it crosses the border) appears twice; that only
    draws the same line twice."""
    needs = {}
    for rid, (_, cs) in regions.items():
        for c in cs:
            needs.setdefault(c['slug'], []).append(rid.replace('/', '_'))
    for slug, rids in needs.items():
        out_path = os.path.join(raw_dir, slug + '.json')
        if os.path.exists(out_path):
            continue
        paths = [os.path.join(parts_dir, f'{slug}@{r}.json') for r in rids]
        if not all(os.path.exists(p) for p in paths):
            continue
        merged = {'s': [], 't': [], 'r': []}
        for p in paths:
            part = json.load(open(p))
            for k in merged:
                merged[k].extend(part[k])
        with open(out_path, 'w') as f:
            json.dump(merged, f)


def main():
    cities_file, work = sys.argv[1], sys.argv[2]
    raw_dir = os.path.join(work, 'raw')
    parts_dir = os.path.join(work, 'parts')
    os.makedirs(raw_dir, exist_ok=True)
    os.makedirs(parts_dir, exist_ok=True)
    cities = json.load(open(cities_file))
    index = json.load(open(os.path.join(work, 'geofabrik-index.json')))
    todo = [c for c in cities if not os.path.exists(os.path.join(raw_dir, c['slug'] + '.json'))]
    regions = plan(todo, index)

    if '--plan' in sys.argv:
        total = 0
        for rid, (url, cs) in sorted(regions.items()):
            size = size_of(url)
            total += size
            print(f'{size / 1e9:6.2f} GB  {rid}: {", ".join(c["slug"] for c in cs)}')
        print(f'{total / 1e9:.1f} GB in {len(regions)} downloads')
        return

    # Smallest downloads first, so most cities are done early.
    order = sorted(regions.items(), key=lambda kv: size_of(kv[1][0]))
    for n, (rid, (url, cs)) in enumerate(order, 1):
        path = os.path.join(work, rid.replace('/', '_') + '.osm.pbf')
        if all(os.path.exists(os.path.join(parts_dir, f'{c["slug"]}@{rid.replace("/", "_")}.json')) for c in cs):
            continue
        print(f'[{n}/{len(order)}] {rid} ({len(cs)} cities)', flush=True)
        subprocess.run(['curl', '-sSfL', '--retry', '5', '--retry-delay', '15', '--retry-all-errors', '-C', '-', '-A', USER_AGENT, '-o', path, url], check=True)
        try:
            for slug, lines in extract(path, cs).items():
                # Partial results per region; merged once every region a city
                # needs is done.
                with open(os.path.join(parts_dir, f'{slug}@{rid.replace("/", "_")}.json'), 'w') as f:
                    json.dump(lines, f)
                print(f'    {slug}: {len(lines["s"])}/{len(lines["t"])}/{len(lines["r"])} ways', flush=True)
        finally:
            os.remove(path)
        merge_finished(regions, parts_dir, raw_dir)


if __name__ == '__main__':
    main()
