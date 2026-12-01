"""Build public/building-age/toronto.pmtiles: every building footprint in
Toronto tagged with roughly when it was built.

Sources, in order of precedence (later ones override earlier):
  1. Parcel era from the City's 2003 construction date map, as digitized by
     Marcel Fortin (U of T Map & Data Library, CC BY-NC 4.0):
     https://doi.org/10.5683/SP3/UCAWTY
  2. Footprints in the 2025 3D Massing that don't overlap anything in the
     2016 3D Massing, or are mostly made of parts first added in the 2018-2025
     yearly snapshots (massing_first.json): built 2015 or later.
  3. Heritage Register construction year, by its address point: exact year.
  4. City-owned buildings (SAPRE inventory, City GIS server): exact year.
  5. Apartment Building Registration YEAR_BUILT, matched by address: exact year.
  5b. Registered condominiums 2002-2018: registration year, by address.
  6. Closed "New Building" permits (2000 on), placed by their address point:
     exact completion year. A rebuild beats the older record.
  7. Landmarks: Wikipedia's tallest-buildings list and Wikidata buildings
     with an English Wikipedia article (landmarks.json), checked by address,
     footprint and height.

Inputs (download into one folder, pass it as the first argument):
  3dmassing2025/  3DMassingShapefile_2025_WGS84.shp   (Open Data: 3d-massing)
  3dmassing2016/  3DMassing_2016_WGS84.shp
  parcels/        Property_Boundaries_Construction_Date.shp  (Borealis, above)
  permits0016.csv, permits17.csv   (Open Data: building-permits-cleared-permits)
  addr.csv        (Open Data: address points, 4326 CSV)
  apt.csv         (Open Data: apartment-building-registration)
  heritage/       heritage register shapefile (Open Data: heritage-register)
  sapre.json      ArcGIS JSON from gis.toronto.ca cot_geospatial29/FeatureServer/2,
                  where=YR_BUILT>0, outSR=4326
  massing_first.json  built by scripts/building-age-massing-years.py
  landmarks.json  built by scripts/building-age-landmarks/ (see its README)
  tobuilt_demolished.json  TOBuilt demolished records with year destroyed
  condos.xlsx     App. 2 by municipal address (Open Data:
                  registered-residential-non-residential-condominiums)

Needs: pip install pyshp shapely pyproj openpyxl ; brew install tippecanoe
Run:   python3 scripts/build-building-age.py <input dir>
"""

import csv
import json
import os
import re
import subprocess
import sys
from collections import Counter

import numpy as np
import shapefile
import shapely
from pyproj import Transformer

SRC = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'building-age', 'toronto.pmtiles')
csv.field_size_limit(10**9)

# Era index → start year. Must match ERAS in app/components/building-age.
ERA_STARTS = [0, 1901, 1916, 1931, 1946, 1961, 1976, 2004, 2015]
PARCEL_CLASS = {
    'Pre-1901': 0, '1901-1915': 1, '1916-1930': 2, '1931-1945': 3,
    '1946-1960': 4, '1961-1975': 5, '1976-2003': 6,
}


def era_of_year(y):
    e = 0
    for i, s in enumerate(ERA_STARTS):
        if y >= s:
            e = i
    return e


to_utm = Transformer.from_crs(4326, 26917, always_xy=True)


def reproject(geoms, src, dst):
    t = Transformer.from_crs(src, dst, always_xy=True)
    return shapely.transform(geoms, lambda xy: np.column_stack(t.transform(xy[:, 0], xy[:, 1])))


def read_polys(path):
    """Polygons from a shapefile, returned in both WGS84 and UTM 17N. The
    City's files named _WGS84 aren't all WGS84 (2025 is Web Mercator), so
    go by the .prj."""
    r = shapefile.Reader(path)
    geoms = []
    for s in r.iterShapes():
        try:
            g = shapely.geometry.shape(s.__geo_interface__)
        except Exception:
            g = shapely.Polygon()
        geoms.append(g)
    geoms = shapely.make_valid(np.array(geoms, dtype=object))
    prj = open(path[:-4] + '.prj').read()
    src = 3857 if 'Mercator' in prj else 4326
    wgs = reproject(geoms, src, 4326) if src != 4326 else geoms
    return wgs, reproject(geoms, src, 26917)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def polygonal(g):
    """Drop the lines and points an intersection can leave behind."""
    if g.geom_type in ('Polygon', 'MultiPolygon'):
        return g
    polys = [p for p in shapely.get_parts(g) if p.geom_type in ('Polygon', 'MultiPolygon')]
    return shapely.union_all(polys) if polys else shapely.Polygon()


# --- footprints, cut along lot lines -----------------------------------------------
# The 3D Massing draws an attached terrace as one polygon, so a row of houses
# would share one date. Cutting footprints along parcel boundaries gives each
# lot its own building, which then takes that lot's era.
log('footprints 2025')
MASSING = os.path.join(SRC, '3dmassing2025', '3DMassingShapefile_2025_WGS84.shp')
_, whole = read_polys(MASSING)
_mr = shapefile.Reader(MASSING)
_mf = [f[0] for f in _mr.fields[1:]]
whole_h = np.array([max(r[_mf.index('AVG_HEIGHT')] or 0, r[_mf.index('MAX_HEIGHT')] or 0)
                    for r in _mr.iterRecords()])

# The massing draws one building as many parts: stacked (podium, tower,
# penthouse) and side by side (one per roof height). Merge parts that overlap
# or share an edge, so a building is dated as a whole; cutting along lot lines
# below splits attached buildings on different lots apart again.
log('merging building parts')
solid = ~shapely.is_empty(whole)
whole, whole_h = whole[solid], whole_h[solid]

# Fixes from OpenStreetMap (scripts/building-age-landmarks/osm_fixes.py):
# sites rebuilt since the massing was traced (Mirvish Village) swap their
# stale massing parts for OSM's, and TTC station buildings the massing leaves
# out are added. Added stations aren't "new since 2016": the massing simply
# never had them.
osm_fix_path = os.path.join(SRC, 'osm_fixes.json')
osm_fixes = json.load(open(osm_fix_path)) if os.path.exists(osm_fix_path) else {'replace': [], 'stations': []}


def osm_poly(coords):
    return shapely.make_valid(shapely.Polygon([to_utm.transform(*c) for c in coords]))


station_added = []
rebuilt_sites = []  # outlines of sites known to be rebuilt
for site in osm_fixes['replace']:
    parts = [osm_poly(p['coords']) for p in site['parts']]
    area = shapely.union_all(parts)
    rebuilt_sites.append(area)
    over = shapely.area(shapely.intersection(whole, area, grid_size=0.01))
    stale = over >= 0.3 * shapely.area(whole)
    whole = np.concatenate([whole[~stale], np.array(parts, dtype=object)])
    whole_h = np.concatenate([whole_h[~stale], [p['h'] for p in site['parts']]])
    log(f"OSM: {site['name']}: {int(stale.sum())} massing parts replaced by {len(parts)}")
for site in osm_fixes.get('clear', []):
    area = shapely.union_all([osm_poly(c) for c in site['parts']])
    over = shapely.area(shapely.intersection(whole, area, grid_size=0.01))
    gone = over >= 0.3 * shapely.area(whole)
    whole, whole_h = whole[~gone], whole_h[~gone]
    log(f"OSM: {site['name']}: {int(gone.sum())} massing parts on construction sites dropped")
_tree = shapely.STRtree(whole)
for st in osm_fixes['stations']:
    g = osm_poly(st['coords'])
    hit = _tree.query(g, predicate='intersects')
    cov = shapely.area(shapely.intersection(g, shapely.union_all(whole[hit]))) / max(g.area, 1) if len(hit) else 0
    if cov < 0.3:
        station_added.append(g)
        whole = np.append(whole, np.array([g], dtype=object))
        whole_h = np.append(whole_h, st['h'])
log('OSM: station buildings added', len(station_added))

# The massing keeps some demolished buildings: a replacement is added as new
# parts on top of the old outline (Regent Park). Where a part first added in
# 2017 or later from a site plan or 3D model overlaps an older part by a
# fifth of the older part's area,
# the older one is gone; drop it so the newest building stands.
mf_path = os.path.join(SRC, 'massing_first.json')
if os.path.exists(mf_path):
    recent_pts = [m for m in json.load(open(mf_path)) if m['first'] >= 2018 or (m['first'] == 2017 and m['src'] in ('Site Plan', 'Site plan', '3D Model'))]
    rp = shapely.points(np.array([to_utm.transform(m['lon'], m['lat']) for m in recent_pts]))
    a, b = shapely.STRtree(whole).query(rp, predicate='within')
    rp_area = np.array([recent_pts[i]['area'] for i in a])
    same = np.abs(shapely.area(whole[b]) - rp_area) <= 0.1 * np.maximum(rp_area, 1)
    recent_part = np.zeros(len(whole), bool)
    recent_part[b[same]] = True
    a, b = shapely.STRtree(whole).query(whole, predicate='intersects')
    pick = (a != b) & recent_part[a] & ~recent_part[b]
    a, b = a[pick], b[pick]
    inter = shapely.area(shapely.intersection(whole[a], whole[b], grid_size=0.01))
    # Total cover of each older part by newer ones: it's gone only if they
    # cover at least half of it (a small addition doesn't erase the
    # Roundhouse).
    cover = np.zeros(len(whole))
    np.add.at(cover, b, inter)
    gone = np.where(cover >= 0.5 * shapely.area(whole))[0]
    keep = np.ones(len(whole), bool)
    keep[gone] = False
    whole, whole_h = whole[keep], whole_h[keep]
    log('demolished parts under newer ones dropped', len(gone))
# Kept for per-piece heights after cutting.
part_geom, part_h = whole.copy(), whole_h.copy()
a, b = shapely.STRtree(whole).query(whole, predicate='intersects')
keep = a < b
a, b = a[keep], b[keep]
shared = shapely.intersection(whole[a], whole[b], grid_size=0.01)
inter = shapely.area(shared)
small = np.minimum(shapely.area(whole[a]), shapely.area(whole[b]))
edge = shapely.length(shared)
link = ((inter > 1) & (inter > 0.05 * small)) | (edge > 2)
parent = np.arange(len(whole))


def root(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]
        i = parent[i]
    return i


for i, j in zip(a[link], b[link]):
    ri, rj = root(i), root(j)
    if ri != rj:
        parent[max(ri, rj)] = min(ri, rj)
roots = np.array([root(i) for i in range(len(whole))])
groups = {}
for i, r in enumerate(roots):
    groups.setdefault(r, []).append(i)
whole = np.array([
    whole[ix[0]] if len(ix) == 1 else polygonal(shapely.union_all(whole[ix], grid_size=0.01))
    for ix in groups.values()
], dtype=object)
whole_h = np.array([whole_h[ix].max() for ix in groups.values()])
whole_area = shapely.area(whole)
log(len(whole), 'buildings after merging parts')
log(len(whole), 'footprints')

log('parcels')
pr = shapefile.Reader(os.path.join(SRC, 'parcels', 'Property_Boundaries_Construction_Date.shp'))
pfields = [f[0] for f in pr.fields[1:]]
cls_i, type_i = pfields.index('Class_name'), pfields.index('F_TYPE')
p_geoms, p_era = [], []
for sr in pr.iterShapeRecords():
    if sr.record[type_i] == 'CORRIDOR':  # road allowances
        continue
    try:
        p_geoms.append(shapely.geometry.shape(sr.shape.__geo_interface__))  # already UTM 17N
    except Exception:
        continue
    p_era.append(PARCEL_CLASS.get(sr.record[cls_i], -1))
p_geoms = shapely.make_valid(np.array(p_geoms, dtype=object))
# The lot map is in the original NAD83 datum; the massing and address points
# are WGS84. In Toronto that puts the lots about 1 m south of the buildings,
# enough to cut a strip off a house onto the next lot (two colours on one
# house). Measured across 14 neighbourhoods by the shift that leaves the
# fewest thin strips: 1.0 m north, 0.2 m west, the same everywhere.
p_geoms = shapely.transform(p_geoms, lambda xy: xy + [-0.2, 1.0])
p_era = np.array(p_era, dtype=np.int16)
p_tree = shapely.STRtree(p_geoms)


log('cutting')
wi, pi = p_tree.query(whole, predicate='intersects')
parts = shapely.intersection(whole[wi], p_geoms[pi], grid_size=0.01)
odd = ~np.isin(shapely.get_type_id(parts), [3, 6])
parts[odd] = [polygonal(g) for g in parts[odd]]
part_area = shapely.area(parts)
keep = part_area > 0.5
wi, pi, parts, part_area = wi[keep], pi[keep], parts[keep], part_area[keep]

# Footprints and lot lines don't line up exactly, so a building spills a
# sliver onto its neighbour's lot. Slivers take the lot of the footprint's
# biggest piece instead of their own.
order = np.lexsort((-part_area, wi))
first = np.ones(len(order), bool)
first[1:] = wi[order][1:] != wi[order][:-1]
main_parcel = np.full(len(whole), -1)
main_parcel[wi[order][first]] = pi[order][first]
sliver = (part_area < 15) & (part_area < 0.25 * whole_area[wi])
pi = np.where(sliver, main_parcel[wi], pi)

# Footprints mostly off any lot (on road allowances, in parks) stay whole.
covered = np.zeros(len(whole))
np.add.at(covered, wi, part_area)
off = np.where(covered < 0.5 * whole_area)[0]

fp = np.concatenate([parts, whole[off]])
fp_h = np.concatenate([whole_h[wi], whole_h[off]])  # tallest part, metres
fp_parcel = np.concatenate([pi, np.full(len(off), -1)])
fp_whole = np.concatenate([wi, off])  # which merged building each piece was cut from
fp_area = shapely.area(fp)
fp_pt = shapely.point_on_surface(fp)
fp_tree = shapely.STRtree(fp)
n = len(fp)
# For display, each piece's height comes from the massing parts actually
# over it, so a house joined to a tower keeps its own height. (fp_h, the
# joined building's tallest part, stays for the checks against listed
# heights.) A part counts where it
# covers at least a fifth of the piece; otherwise the joined building's
# tallest part stands in.
pa, pb = shapely.STRtree(part_geom).query(fp, predicate='intersects')
p_inter = shapely.area(shapely.intersection(fp[pa], part_geom[pb], grid_size=0.01))
ok = p_inter >= 0.2 * fp_area[pa]
own_h = np.zeros(n)
np.maximum.at(own_h, pa[ok], part_h[pb[ok]])
fp_h_own = np.where(own_h > 0, own_h, fp_h)
del part_geom, part_h, pa, pb, p_inter
era = np.where(fp_parcel >= 0, p_era[np.maximum(fp_parcel, 0)], -1).astype(np.int16)
year = np.zeros(n, dtype=np.int16)
# Heritage register year of the original building at the address. Kept
# apart from `year` so a facade kept under a newer building can show both.
old_year = np.zeros(n, dtype=np.int16)
# Where each date came from, as a code. The tooltip names them, so these must
# match SOURCES in app/components/building-age/BuildingAgeMap.js.
S_2003, S_MASSING, S_HEIGHT, S_HERITAGE, S_CITY, S_APT, S_CONDO, S_PERMIT, \
    S_WIKIDATA, S_TOBUILT, S_WIKIPEDIA, S_HAND, S_RENO, S_OSM_SITE = range(1, 15)
date_src = np.where(era >= 0, S_2003, 0).astype(np.int8)
old_src = np.zeros(n, dtype=np.int8)
log(n, 'buildings after cutting; parcel era', sorted(Counter(era.tolist()).items()))

# --- 2. new since 2016 -------------------------------------------------------
log('footprints 2016')
_, old = read_polys(os.path.join(SRC, '3dmassing2016', '3DMassing_2016_WGS84.shp'))
old_tree = shapely.STRtree(old)
fi, oi = old_tree.query(fp, predicate='intersects')
overlap = np.zeros(n)
inter = shapely.area(shapely.intersection(fp[fi], old[oi]))
np.add.at(overlap, fi, inter)
# Under a fifth covered by any 2016 footprint, and big enough to be a real
# building rather than a sliver the two surveys traced differently.
in2016 = overlap / np.maximum(fp_area, 1)  # share of each building covered in 2016
new16 = (in2016 < 0.2) & (fp_area > 25)

# The City adds new buildings to the massing each year. A building made up
# mostly of parts first added in the 2018-2025 snapshots (2017 only from a
# site plan or 3D model) went up
# recently, even where it overlaps an old outline from 2016 (Regent Park).
# Re-surveys of old buildings (much of downtown re-traced in 2023) are
# matched to their earlier outline in building-age-massing-years.py.
# massing_first.json comes from scripts/building-age-massing-years.py; tested
# against closed permits, 90% of these were finished 2015 or later.
mf_path = os.path.join(SRC, 'massing_first.json')
if os.path.exists(mf_path):
    mf = [m for m in json.load(open(mf_path)) if m['first'] >= 2018 or (m['first'] == 2017 and m['src'] in ('Site Plan', 'Site plan', '3D Model'))]
    mpts = shapely.points(np.array([to_utm.transform(m['lon'], m['lat']) for m in mf]))
    a, b = fp_tree.query(mpts, predicate='intersects')
    new_area = np.zeros(n)
    np.add.at(new_area, b, np.array([mf[i]['area'] for i in a]))
    recent = (new_area >= 0.5 * fp_area) & (fp_area > 25)
    log('mostly 2018+ massing parts', int(recent.sum()), 'of which not already new since 2016', int((recent & ~new16).sum()))
    new16 |= recent

# A new building that straddles old lot lines gets cut into pieces, and a
# piece on its own may not look new. If most of the joined building is new,
# every piece is.
new_by_whole = np.zeros(len(whole))
np.add.at(new_by_whole, fp_whole, np.where(new16, fp_area, 0))
mostly_new = new_by_whole[fp_whole] >= 0.5 * whole_area[fp_whole]
log('pieces of mostly-new buildings marked new', int((mostly_new & ~new16).sum()))
new16 |= mostly_new
if station_added:
    in_station = shapely.contains(shapely.union_all(station_added).buffer(0.5), fp_pt)
    new16 &= ~in_station
# Sites known to be rebuilt are new, whatever stood there in 2016; older
# heritage dates there then show as the original part.
for site in rebuilt_sites:
    new16 |= shapely.contains(site.buffer(0.5), fp_pt)
era[new16] = 8
date_src[new16] = S_MASSING
for site in rebuilt_sites:
    date_src[new16 & shapely.contains(site.buffer(0.5), fp_pt)] = S_OSM_SITE

# The 2003 map shows what stood on each lot in 2003. A lot it dates before
# 1946 that now holds a tower over 30 m was almost certainly rebuilt after
# 2003: buildings that tall from before the war are rare. Mark these as built
# after 2003 (an estimate); exact sources below override it.
guess = np.zeros(n, bool)
parcel_era = np.where(fp_parcel >= 0, p_era[np.maximum(fp_parcel, 0)], -1)
rebuilt = (parcel_era >= 0) & (parcel_era <= 3) & (fp_h > 30) & (fp_area > 300) & ~new16
era[rebuilt] = 7
guess[rebuilt] = True
date_src[rebuilt] = S_HEIGHT
log('tall on pre-1946 lot, so after 2003', int(rebuilt.sum()))
log('new since 2016', int(new16.sum()))

# --- address points ------------------------------------------------------------
log('address points')
addr_pt = {}  # ADDRESS_POINT_ID -> (x, y) UTM
addr_by_text = {}
addr_no_ward = {}  # for sources without a ward; only unambiguous keys are used
for r in csv.DictReader(open(os.path.join(SRC, 'addr.csv'), encoding='utf-8')):
    try:
        lon, lat = json.loads(r['geometry'])['coordinates'][0]
    except Exception:
        continue
    x, y = to_utm.transform(lon, lat)
    addr_pt[r['ADDRESS_POINT_ID']] = (x, y)
    num = r['LO_NUM']
    street = ' '.join(r['LINEAR_NAME_FULL'].upper().split())
    ward = r['WARD'].lstrip('0')
    addr_by_text.setdefault(f'{num} {street} {ward}', (x, y))
    addr_no_ward.setdefault(f'{num} {street}', set()).add((round(x), round(y)))


def match_points(points, years, accept=None, original=False, kinds=None, max_dist=15, earliest=False, name='', source=0):
    """Give each point's year to the nearest building within 15 m on the same
    lot (address points often sit on the lot's frontage rather than on the
    roof). A point on no lot takes the nearest building. Later years win,
    or earlier ones with `earliest`.
    `accept(building, year)` can veto a match; the point is then dropped
    rather than moved to another building, or return 'original' to keep the
    year only as the building's original date (with `original` set)."""
    pts = shapely.points(np.array(points))
    years = np.array(years)
    order = np.argsort(-years if earliest else years, kind='stable')
    pts, years = pts[order], years[order]
    kinds = np.array(kinds)[order] if kinds is not None else [None] * len(pts)
    pt_parcel = np.full(len(pts), -1)
    a, b = p_tree.query(pts, predicate='intersects')
    pt_parcel[a] = b
    a, b = fp_tree.query(pts, predicate='dwithin', distance=max_dist)
    ok = (pt_parcel[a] == -1) | (fp_parcel[b] == pt_parcel[a])
    a, b = a[ok], b[ok]
    d = shapely.distance(pts[a], fp[b])
    best, second = {}, {}
    for p_i, b_i, dist in zip(a, b, d):
        if p_i not in best or dist < best[p_i][1]:
            if p_i in best:
                second[p_i] = best[p_i][1]
            best[p_i] = (b_i, dist)
        elif p_i not in second or dist < second[p_i]:
            second[p_i] = dist
    # A point outside every building with two about equally close (within
    # 3 m of each other) could belong to either: skip it rather than guess.
    ambiguous = [p_i for p_i, (b_i, dist) in best.items()
                 if dist > 0.5 and p_i in second and second[p_i] - dist < 3]
    for p_i in ambiguous:
        del best[p_i]
    if name:
        log(f'  {name}: {len(ambiguous)} skipped as ambiguous')
    # Sorted so the winning record on a building is applied last.
    hits = 0
    # Holdout test: how often did the map already agree with this source
    # before it overrode anything?
    test = Counter()
    for p_i in sorted(best):
        b_i = best[p_i][0]
        truth, had = era_of_year(years[p_i]), era[b_i]
        test['unknown' if had < 0 else 'same era' if had == truth else
             'one era off' if abs(had - truth) == 1 else 'further off'] += 1
        verdict = accept(b_i, years[p_i], kinds[p_i]) if accept else True
        if verdict and original:
            old_year[b_i] = years[p_i]
            old_src[b_i] = source
        if verdict != True:
            continue
        hits += 1
        year[b_i] = years[p_i]
        date_src[b_i] = source
        era[b_i] = era_of_year(years[p_i])
        if guess[b_i]:
            guess_test[b_i] = years[p_i]
        guess[b_i] = False
    if name:
        total = sum(test.values()) or 1
        log(f'  test vs {name}:', ', '.join(f'{k} {v / total:.0%}' for k, v in test.most_common()))
    return hits


lot_era = era.copy()  # the 2003 map's era, before anything overrides it
guess_test = {}  # building -> exact year found for a 'rebuilt after 2003' estimate


def plausible_old(b_i, y, kind=None):
    """A heritage register year names the original building at an address,
    which may now be a fragment kept inside something newer (a chapel inside a
    hospital, a facade under a tower). It isn't the main date when the
    footprint is new since 2016, or when the 2003 map dates the lot two or more
    eras later; it then shows only as the original date."""
    # A listed house can't be a footprint the size of a hospital wing.
    if kind[0] == 'Residential' and fp_area[b_i] > 600:
        return False
    if new16[b_i]:
        return 'original'
    # A listing that names itself as part of a bigger site ("this address
    # includes the heritage buildings known as...", a retained facade) dates
    # only that part. Keep it as the original date on anything big.
    if kind[1] and fp_area[b_i] > 600:
        return 'original'
    # Past 3,000 m2 a footprint is usually a complex that took in an older
    # building (Brookfield Place and its reassembled bank facade). Only public,
    # religious and school buildings are that big by themselves.
    if fp_area[b_i] > 3000 and kind[0] not in ('Public', 'Religious', 'Educational'):
        return 'original'
    if lot_era[b_i] < 0 or lot_era[b_i] - era_of_year(y) < 2:
        return True
    return 'original'


def plausible_new(b_i, y, cost=0):
    """Checks on a non-residential permit before it re-dates a building. One
    finished in 2019 or later can't already be in the 2016 outlines. And the
    permit's cost has to be enough to put up the whole building (at least
    $300 per m2 of footprint); otherwise it was for something smaller on the
    lot, like a pavilion beside Union Station."""
    if y >= 2019 and in2016[b_i] >= 0.5:
        return False
    # A heritage building with the same footprint was renovated, not rebuilt
    # (Union Station's 2010s revitalization).
    if year[b_i] and old_year[b_i] == year[b_i] and in2016[b_i] >= 0.5:
        return False
    return cost >= 300 * fp_area[b_i]


# --- 3. heritage register --------------------------------------------------------
log('heritage register')
import glob
hr = shapefile.Reader(glob.glob(os.path.join(SRC, 'heritage', '*.shp'))[0])
hf = [f[0] for f in hr.fields[1:]]
NOT_A_BUILDING_WORD = re.compile(r'\b(wall|walls|fence|gates?|monument|statue|cenotaph|memorial|bridge)\b', re.I)
BUILDING_WORD = re.compile(r'\b(hall|house|church|building|centre|center|school|bank|hotel|station|block|terrace|tower|chapel|library|lodge|store|office|theatre)\b', re.I)


def not_a_building(description):
    """True when the listing's first phrase names a wall, gate, monument and
    so on, not a building (but "Memorial Hall" is a building)."""
    first = re.split(r'[,;]', description or '', maxsplit=1)[0]
    return bool(NOT_A_BUILDING_WORD.search(first)) and not BUILDING_WORD.search(first)
PART_OF = re.compile(r'includes|fa[cç]ade|portion|retain|incorporat|remnant', re.I)
pts, yrs, kinds = [], [], []
listed_pts = []  # every listing, dated or not
# Listings whose point sits on the wrong building of a shared lot: (lon, lat)
# inside the listed one. 90 Croatia St is Kent School (1907); its point is on
# the old Brockton school, now the new Bloor Collegiate.
HERITAGE_POINT_FIX = {'90  CROATIA ST': (-79.43560, 43.65900)}
# Use the point geometry (WGS84). The X_COORDINA/Y_COORDINA columns are in an
# older datum and land about 220 m south of the building.
for shp, rec in zip(hr.iterShapes(), hr.iterRecords()):
    r = dict(zip(hf, rec))
    if r['BUILDING_T'] == 'Demolished' or str(r['YEAR_DEMOL']).strip():
        continue
    # Walls, gates and monuments aren't buildings; they'd land on the nearest
    # one (the 1851 asylum wall on CAMH).
    if not_a_building(r['DESCRIPTIO']):
        continue
    if r['ADDRESS'] in HERITAGE_POINT_FIX:
        shp.points = [HERITAGE_POINT_FIX[r['ADDRESS']]]
    if shp.points:
        listed_pts.append(to_utm.transform(*shp.points[0]))
    # Ranges ("1913-1927") give the build period; the last year is when the
    # building was finished.
    found = re.findall(r'1[6-9]\d\d|20[0-2]\d', str(r['CONSTRUCTI']))
    if not found or not shp.points:
        continue
    pts.append(to_utm.transform(*shp.points[0]))
    yrs.append(int(found[-1]))
    kinds.append((r['BUILDING_T'], bool(PART_OF.search(r['DESCRIPTIO'] or ''))))
# Houses match within 10 m. Larger listed buildings can have their address
# point on the street edge, so they get 25 m (still on the same lot only).
kinds = np.array(kinds, dtype=object)
house = np.array([k[0] == 'Residential' for k in kinds])
for sel, dist in ((house, 10), (~house, 25)):
    log('heritage', 'houses' if dist == 10 else 'other', int(sel.sum()), 'matched', match_points(
        [p for p, k in zip(pts, sel) if k], [y for y, k in zip(yrs, sel) if k],
        plausible_old, original=True, kinds=kinds[sel], max_dist=dist,
        earliest=True, name='heritage register', source=S_HERITAGE))

# A heritage listing on the lot means the old building is still there, so
# undo the "tall, so rebuilt after 2003" estimate for it (Casa Loma's towers).
lp = shapely.points(np.array(listed_pts))
lp_parcel = np.full(len(lp), -1)
a, b = p_tree.query(lp, predicate='intersects')
lp_parcel[a] = b
a, b = fp_tree.query(lp, predicate='dwithin', distance=25)
same = (fp_parcel[b] == lp_parcel[a]) | (lp_parcel[a] == -1)
undo = np.unique(b[same])
undo = undo[guess[undo]]
era[undo] = parcel_era[undo]
guess[undo] = False
date_src[undo] = np.where(era[undo] >= 0, S_2003, 0)
log('estimate undone on heritage-listed buildings', len(undo))

# --- 4. City-owned buildings ------------------------------------------------------
# SAPRE building inventory (City GIS server, cot_geospatial29 layer 2): City
# facilities with the year built. A footprint far bigger than the facility's
# floor area means the point landed on the wrong building.
log('city buildings')
pts, yrs, gfa = [], [], []
for ft in json.load(open(os.path.join(SRC, 'sapre.json'))):
    a, g = ft['attributes'], ft.get('geometry')
    if not g or not a['YR_BUILT'] or not 1750 <= a['YR_BUILT'] <= 2026:
        continue
    pts.append(to_utm.transform(g['x'], g['y']))
    yrs.append(a['YR_BUILT'])
    gfa.append(a['GFA_M2'] or 0)


def fits_floor_area(b_i, y, floor_area):
    if floor_area and fp_area[b_i] > 2 * floor_area:
        return False
    # The inventory sometimes gives a restoration year (St Lawrence Hall:
    # 1967). A heritage year two or more eras older wins.
    if year[b_i] and old_year[b_i] == year[b_i] and era_of_year(y) - era_of_year(year[b_i]) >= 2:
        return False
    return True


log('city buildings', len(pts), 'matched', match_points(
    pts, yrs, fits_floor_area, kinds=gfa, max_dist=25, name='City building inventory', source=S_CITY))

# --- 5. apartment registration -------------------------------------------------------
log('apartments')
pts, yrs = [], []
for r in csv.DictReader(open(os.path.join(SRC, 'apt.csv'), encoding='utf-8', errors='replace')):
    y = r['YEAR_BUILT'].strip()
    if not y.isdigit() or not 1800 <= int(y) <= 2026:
        continue
    m = re.match(r'\s*(\d+)\S*\s+(.*)', r['SITE_ADDRESS'])
    if not m:
        continue
    key = f"{m.group(1)} {' '.join(m.group(2).upper().split())} {r['WARD'].strip().lstrip('0')}"
    if key in addr_by_text:
        pts.append(addr_by_text[key])
        yrs.append(int(y))
log('apartments', len(pts), 'matched', match_points(pts, yrs, name='apartment registry', source=S_APT))

# --- 5b. registered condominiums ---------------------------------------------------
# A condo registers once it's built, so registration year stands in for the
# year it was finished. Fills rebuilds of 2002-2018 the permit files miss.
log('condos')
import openpyxl
pts, yrs = [], []
ws = openpyxl.load_workbook(os.path.join(SRC, 'condos.xlsx'), read_only=True).worksheets[0]
for row in ws.iter_rows(values_only=True):
    if not row or not isinstance(row[0], (int, float)) or not hasattr(row[3], 'year'):
        continue
    key = f"{int(row[0])} {' '.join(str(row[1]).upper().split())}"
    spots = addr_no_ward.get(key, ())
    if len(spots) == 1:
        pts.append(next(iter(spots)))
        yrs.append(row[3].year)
log('condos', len(pts), 'matched', match_points(pts, yrs, name='condo registrations', source=S_CONDO))

# --- 6. new building permits -------------------------------------------------------
log('permits')
TEMPORARY = re.compile(r'temporary|site office|sales (office|centre|center|pavilion)|trailer|modules?\b|portable|shoring|hoarding|tent\b', re.I)
SKIP_STRUCT = re.compile(r'garage|access|porch|pavilion|pool|shed|deck|tent|sign|other', re.I)
HOUSE = re.compile(r'SFD|Semi|Townhouse|Duplex|Unit - |Triplex|New Housing', re.I)
latest = {}  # address point -> (year, is a house)
for f in ('permits0016.csv', 'permits17.csv'):
    for r in csv.DictReader(open(os.path.join(SRC, f), encoding='utf-8', errors='replace')):
        work = r['WORK']
        if not (work.startswith('New Building') or work in ('New R Building', 'New NR Building')):
            continue
        if r['STATUS'] != 'Closed' or not r['COMPLETED_DATE'][:4].isdigit():
            continue
        if SKIP_STRUCT.search(r['STRUCTURE_TYPE'] or '') and 'New Housing' not in r['STRUCTURE_TYPE']:
            continue
        if TEMPORARY.search(r['DESCRIPTION'] or ''):
            continue
        y = int(r['COMPLETED_DATE'][:4])
        if not 2000 <= y <= 2026:
            continue
        geo = (r['GEO_ID'] or '').strip()
        if geo in addr_pt and y >= latest.get(geo, (0,))[0]:
            try:
                cost = float(r['EST_CONST_COST'] or 0)
            except ValueError:
                cost = 0
            latest[geo] = (y, bool(HOUSE.search(r['STRUCTURE_TYPE'] or '')), cost)
# A rebuilt house often sits on much the same footprint as the one it
# replaced, so the 2016 check only applies to everything else.
for houses in (True, False):
    geos = [g for g, (y, h, c) in latest.items() if h == houses]
    log('permit addresses', 'houses' if houses else 'other', len(geos), 'matched', match_points(
        [addr_pt[g] for g in geos], [latest[g][0] for g in geos], None if houses else plausible_new,
        kinds=[latest[g][2] for g in geos], name='permits ' + ('houses' if houses else 'other'), source=S_PERMIT))


# --- 7. landmarks -------------------------------------------------------------------
# Notable buildings with a known completion year (Wikipedia's list of tallest
# buildings in Toronto, and Wikidata items with an English Wikipedia article
# whose type is a building). Wikidata coordinates are often rough, so a
# landmark is placed by street address where it has one, otherwise only on a
# footprint its coordinate falls inside; where a height is listed, the
# footprint's massing height must roughly agree. Applied last: these are the
# most reliable dates on the map. Every match is written to
# landmarks_review.csv beside the inputs.
STREET_TYPES = {'STREET': 'ST', 'AVENUE': 'AVE', 'BOULEVARD': 'BLVD', 'ROAD': 'RD', 'DRIVE': 'DR',
                'PLACE': 'PL', 'CRESCENT': 'CRES', 'SQUARE': 'SQ', 'TERRACE': 'TER', 'COURT': 'CRT',
                'PARKWAY': 'PKWY', 'CIRCLE': 'CRCL', 'GARDENS': 'GDNS', 'HEIGHTS': 'HTS',
                'EAST': 'E', 'WEST': 'W', 'NORTH': 'N', 'SOUTH': 'S'}


def norm_address(a):
    words = re.sub(r'[^\w\s-]', ' ', a.upper()).split()
    return ' '.join(STREET_TYPES.get(w, w) for w in words)


addr_toronto = {}
for r in csv.DictReader(open(os.path.join(SRC, 'addr.csv'), encoding='utf-8')):
    try:
        lon, lat = json.loads(r['geometry'])['coordinates'][0]
    except Exception:
        continue
    addr_toronto.setdefault(norm_address(r['ADDRESS_FULL']), set()).add(to_utm.transform(lon, lat))

log('landmarks')
review = []
applied = 0
landmark_year = {}  # building -> year from an earlier landmark
landmark_src = {}  # building -> that landmark's source code


def landmark_code(src):
    if src.startswith('wikidata'):
        return S_WIKIDATA
    if src.startswith('ACO'):
        return S_TOBUILT
    if src.startswith('wikipedia'):
        return S_WIKIPEDIA
    return S_HAND
siblings = {}
for i, w_ in enumerate(fp_whole):
    siblings.setdefault(w_, []).append(i)
landmarks = json.load(open(os.path.join(SRC, 'landmarks.json')))
# TTC stations go in with the Wikidata landmarks (first, so anything better
# placed or checked by hand overrides them), at a point inside the station's
# OSM building.
station_lms = []
for st in osm_fixes['stations']:
    pt = shapely.point_on_surface(shapely.Polygon(st['coords']))
    station_lms.append({'name': st['name'], 'year': st['year'], 'lon': pt.x, 'lat': pt.y, 'addr': None,
                        'height': None, 'src': 'wikidata ' + st['qid'], 'original': None, 'station': True})
for lm in station_lms + landmarks:
    b_i, how = None, ''
    spots = addr_toronto.get(norm_address(lm['addr'])) if lm.get('addr') else None
    if spots and len(spots) == 1:
        pt = shapely.Point(next(iter(spots)))
        par = p_tree.query(pt, predicate='intersects')
        cand = fp_tree.query(pt, predicate='dwithin', distance=25)
        cand = [c for c in cand if not len(par) or fp_parcel[c] in par]
        if cand:
            ds = sorted((shapely.distance(pt, fp[c]), -fp_area[c], c) for c in cand)
            if ds[0][0] > 0.5 and len(ds) > 1 and ds[1][0] - ds[0][0] < 3:
                how = 'address (ambiguous)'
            else:
                b_i = ds[0][2]
                how = 'address'
    if b_i is None and lm.get('lon') is not None:
        pt = shapely.Point(to_utm.transform(lm['lon'], lm['lat']))
        inside = fp_tree.query(pt, predicate='intersects')
        if len(inside):
            b_i = max(inside, key=lambda c: fp_area[c])
            how = 'coordinate'
        elif lm.get('near'):
            # Precise points (the middle of an OpenStreetMap building) can land
            # in a courtyard: take the nearest footprint within 15 m on the lot.
            par = p_tree.query(pt, predicate='intersects')
            cand = [c for c in fp_tree.query(pt, predicate='dwithin', distance=15)
                    if not len(par) or fp_parcel[c] in par]
            if cand:
                b_i = min(cand, key=lambda c: shapely.distance(pt, fp[c]))
                how = 'near coordinate'
    status = ''
    if b_i is None:
        status = 'ambiguous address' if how == 'address (ambiguous)' else 'no building found'
    elif lm.get('height') and fp_h[b_i] and not (0.5 * lm['height'] <= fp_h[b_i] <= 1.3 * lm['height']):
        status = f"height mismatch: listed {lm['height']:.0f} m, footprint {fp_h[b_i]:.0f} m"
    before = ''
    if b_i is not None:
        before = (str(year[b_i]) if year[b_i] else f'era {ERA_STARTS[era[b_i]]}+' if era[b_i] >= 0 else 'unknown')
        if old_year[b_i]:
            before += f' (original {old_year[b_i]})'
    if not status and lm.get('station') and (new16[b_i] or (year[b_i] > lm['year'] and date_src[b_i] in (S_PERMIT, S_CONDO, S_APT))):
        # A station rebuilt or given a new entrance since it opened.
        status = 'kept newer date'
    if not status and date_src[b_i] == S_OSM_SITE and era_of_year(lm['year']) < era[b_i]:
        # A site rebuilt since 2016 that keeps the old building's facade (Bloor
        # Collegiate at Bloor and Dufferin): the landmark is the older part.
        old_year[b_i], old_src[b_i] = lm['year'], landmark_code(lm['src'])
        status = 'older part of rebuilt site'
    if not status and lm['src'] == 'ACO Toronto TOBuilt' and year[b_i] >= 2000 and lm['year'] < year[b_i]:
        # A newer permit, condo or massing date means the building TOBuilt
        # describes was replaced (or wrapped by something newer).
        status = 'kept newer date'
    if not status:
        if old_year[b_i] and era_of_year(old_year[b_i]) < era_of_year(lm['year']):
            pass  # keeps its stripes: an older part inside a newer landmark
        # Two landmarks on one footprint are one complex (a tower attached to
        # a mall): keep both, the newer as the fill and the older as stripes.
        prev = landmark_year.get(b_i)
        y_new = max(lm['year'], prev) if prev else lm['year']
        if lm.get('approx'):
            # Dated to an era only (from aerial photos): no exact year.
            year[b_i], era[b_i], old_year[b_i], guess[b_i] = 0, era_of_year(lm['year']), 0, False
            date_src[b_i], old_src[b_i] = landmark_code(lm['src']), 0
            applied += 1
            review.append([lm['name'], lm['year'], lm['src'], how, before, 'applied (era only)'])
            continue
        code = landmark_code(lm['src'])
        year[b_i] = y_new
        era[b_i] = era_of_year(y_new)
        guess[b_i] = False
        prev_code = landmark_src.get(b_i, code)
        date_src[b_i] = code if y_new == lm['year'] else prev_code
        if prev and prev != lm['year']:
            old_year[b_i] = min(lm['year'], prev)
            old_src[b_i] = code if lm['year'] < prev else prev_code
        elif lm.get('original'):
            old_year[b_i] = lm['original']
            old_src[b_i] = code
        elif lm['src'] == 'checked by hand':
            # Checked entries also settle the original date: clear one a
            # misplaced heritage record left behind.
            old_year[b_i] = 0
            old_src[b_i] = 0
        landmark_year[b_i] = y_new
        landmark_src[b_i] = date_src[b_i]
        # A landmark spanning several lots (the SkyDome) was cut into pieces;
        # give its date to the other pieces too, where nothing else dates them.
        for o in siblings.get(fp_whole[b_i], ()):
            if o != b_i and era[o] < 0 and not year[o]:
                year[o], era[o] = y_new, era_of_year(y_new)
                date_src[o] = date_src[b_i]
                if old_year[b_i]:
                    old_year[o] = old_year[b_i]
                    old_src[o] = old_src[b_i]
        applied += 1
        status = 'applied'
    review.append([lm['name'], lm['year'], lm['src'], how, before, status])
with open(os.path.join(SRC, 'landmarks_review.csv'), 'w', newline='') as fh:
    w = csv.writer(fh)
    w.writerow(['name', 'year', 'source', 'placed by', 'map before', 'status'])
    w.writerows(review)
log('landmarks', len(review), 'applied', applied, Counter(r[5].split(':')[0] for r in review))

# TOBuilt also records buildings that were destroyed, with the year. Whatever
# stands at that address now went up later, so a building there with no
# exact year and an older era gets "built after" that year (the Ford Hotel,
# destroyed 1974, at 595 Bay).
after_year = np.zeros(n, dtype=np.int16)
dem_path = os.path.join(SRC, 'tobuilt_demolished.json')
if os.path.exists(dem_path):
    hits = 0
    for d in json.load(open(dem_path)):
        if not d.get('destroyed') or not d.get('address'):
            continue
        m = re.match(r'\s*(\d+)[A-Za-z]?(?:\s*-\s*\d+[A-Za-z]?)?\s+(.+)', d['address'])
        spots = addr_toronto.get(norm_address(f'{m.group(1)} {m.group(2)}')) if m else None
        if not spots or len(spots) != 1:
            continue
        pt = shapely.Point(next(iter(spots)))
        par = p_tree.query(pt, predicate='intersects')
        cand = [c for c in fp_tree.query(pt, predicate='dwithin', distance=25) if not len(par) or fp_parcel[c] in par]
        if not cand:
            continue
        b_i = min(cand, key=lambda c: shapely.distance(pt, fp[c]))
        y = d['destroyed']
        if year[b_i] or (era[b_i] >= 0 and ERA_STARTS[era[b_i]] > y):
            continue
        after_year[b_i] = y
        era[b_i] = era_of_year(min(y + 1, 2026))
        date_src[b_i] = S_TOBUILT
        hits += 1
    log('built after a destroyed building', hits)

# One joined building, mixed dates: pieces cut along old lot lines can keep
# the 2003 map's era while another piece has a recent year (Regent Park's
# new blocks). Where modern pieces (an exact year from 2004 on, or new since
# 2016) make up at least 30% of the joined building, the other pieces that
# only have a lot era take the newest date. Exact and heritage dates stay.
modern = ((year >= 2004) | new16) & (era >= 0)
modern_area = np.zeros(len(whole))
np.add.at(modern_area, fp_whole, np.where(modern, fp_area, 0))
newest = np.zeros(len(whole), dtype=np.int16)
np.maximum.at(newest, fp_whole, np.where(modern, year, 0))
lot_only = (year == 0) & (old_year == 0) & (era < 7) & ~guess
take = lot_only & (modern_area[fp_whole] >= 0.3 * whole_area[fp_whole]) & (modern_area[fp_whole] > 0)
yr_new = newest[fp_whole]
# The source of that newest piece (or of the massing, when none has a year).
newest_src = np.full(len(whole), S_MASSING, dtype=np.int8)
for i in np.where(modern & (year > 0))[0]:
    if year[i] == newest[fp_whole[i]]:
        newest_src[fp_whole[i]] = date_src[i]
date_src[take] = newest_src[fp_whole[take]]
year[take & (yr_new > 0)] = yr_new[take & (yr_new > 0)]
era[take] = np.where(yr_new[take] > 0, np.vectorize(era_of_year)(np.maximum(yr_new[take], 1)), 8)
log('older lot dates on mostly-modern buildings replaced by the newest', int(take.sum()))

# --- 8. major house renovations -----------------------------------------------------
# A closed permit that puts a whole new storey on a house (a bungalow made
# two storeys, a third floor on top) leaves the original house as a part of
# a mostly new one: the renovation year becomes the main date and the old
# date shows as stripes. Hand-checked against four random samples of 50
# permit descriptions: 93% described a full new storey. Applied after the
# take-newest step so a renovation can't re-date the neighbours in a row.
RENO_FLOOR = re.compile(r"(second|2nd|third|3rd)[\s-]*(storey|story|floor|flr)[\s-]*(addition|add'?n|extension)|addition\s+(of|for|to)\s+(a\s+)?(new\s+)?(second|2nd|third|3rd)\s*(storey|story|floor)|new\s+(second|2nd|third|3rd)\s*(storey|story|floor)\b(?!\s*(balcony|deck|rear deck|terrace|walk))|(second|2nd|third|3rd)\s*(storey|story|floor)\s+over\s+(the\s+)?(entire\s+)?existing", re.I)
# Partial jobs: over a garage or an old addition, at the rear, or small.
RENO_NOT = re.compile(r"partial|portion|part of|(over|above|on top of) (the |an? )?(existing )?([\w-]+ ){0,3}(garage|porch|kitchen|sunroom|addition|rear)|(at|to|on) (the )?rear|rear (second|2nd|third|3rd)|(first|ground|1st|main)[\s-]*(floor|storey|story)?\s*(and|&|\+)\s*(second|2nd)[\s-]*(floor|storey|story)\s*addition|\b(two|2)\s+(second|2nd)[\s-]*(storey|story|floor)\s+additions|(second|2nd|third|3rd)[\s-]*(storey|story|floor)\s+(rear|side|front)\s+addition|bathroom|washroom|dormer|deck addition|balcony addition|\b(\d{1,2}(\.\d+)?)\s*(m2|sm|sq\.? ?m)\b", re.I)
RENO_HOUSE = re.compile(r'SFD|Semi|Detached|Duplex|Triplex|Townhouse|Row', re.I)
RENO_TYPES = {'Small Residential Projects', 'Building Additions/Alterations', 'Residential Building Permit'}
old_era = np.full(n, -1, dtype=np.int16)  # original era when it has no exact year
reno = {}  # address point -> latest renovation year
for f in ('permits0016.csv', 'permits17.csv'):
    for r in csv.DictReader(open(os.path.join(SRC, f), encoding='utf-8', errors='replace')):
        d, struct = r['DESCRIPTION'] or '', r['STRUCTURE_TYPE'] or ''
        if not (r['PERMIT_TYPE'].strip() in RENO_TYPES
                and r['WORK'].strip() in ('Addition(s)', 'Multiple Projects', 'Interior Alterations')
                and r['STATUS'].strip() == 'Closed' and r['COMPLETED_DATE'][:4].isdigit()
                and RENO_HOUSE.search(struct) and RENO_FLOOR.search(d) and not RENO_NOT.search(d)):
            continue
        try:
            if float(r['EST_CONST_COST'] or 0) < 150000:
                continue
        except ValueError:
            continue
        # Semis mostly have two storeys already: only a third floor counts.
        if re.search('semi', struct, re.I) and not re.search(r'(third|3rd)[\s-]*(storey|story|floor|flr)', d, re.I):
            continue
        geo, y = (r['GEO_ID'] or '').strip(), int(r['COMPLETED_DATE'][:4])
        if geo in addr_pt and 2000 <= y <= 2026 and y > reno.get(geo, 0):
            reno[geo] = y
reno_hits = []


def renovate(b_i, y, kind=None):
    # Only a house with an older date of its own, nothing newer, and no
    # second date already.
    if fp_area[b_i] > 600 or era[b_i] < 0 or guess[b_i] or new16[b_i] or after_year[b_i] or old_year[b_i]:
        return False
    if (year[b_i] and year[b_i] >= y) or era[b_i] >= era_of_year(y):
        return False
    if year[b_i]:
        old_year[b_i] = year[b_i]
    else:
        old_era[b_i] = era[b_i]
    old_src[b_i] = date_src[b_i]
    year[b_i], era[b_i] = y, era_of_year(y)
    date_src[b_i] = S_RENO
    reno_hits.append(b_i)
    return False  # already applied


geos = list(reno)
match_points([addr_pt[g] for g in geos], [reno[g] for g in geos], renovate, name='major renovations')
log('major renovations', len(reno), 'permits', len(reno_hits), 'houses re-dated')

log('final', sorted(Counter(era.tolist()).items()))
if guess_test:
    after = sum(y > 2003 for y in guess_test.values())
    log(f'  test of the after-2003 estimate: {after}/{len(guess_test)} checked buildings were built after 2003')
log('two dates', int(((old_year > 0) & ((era < 0) | (np.vectorize(era_of_year)(old_year) < era))).sum()))

# --- spot checks -------------------------------------------------------------------
# Well-known buildings and the year the one standing now was finished. Each
# should land in the right era (or carry it as its original date).
SPOT_CHECKS = [
    ('60 Queen St W', 1899, 'Old City Hall'),
    ('100 Queen St W', 1965, 'City Hall'),
    ('1 Bedford Rd', 2011, 'One Bedford'),
    ('1 Austin Ter', 1914, 'Casa Loma'),
    ('65 Front St W', 1927, 'Union Station'),
    ('100 King St W', 1975, 'First Canadian Place'),
    ('1 Blue Jays Way', 1989, 'Rogers Centre'),
    ('40 Bay St', 1999, 'Scotiabank Arena'),
    ('220 Yonge St', 1977, 'Eaton Centre'),
    ('178 Victoria St', 1894, 'Massey Hall'),
    ('60 Simcoe St', 1982, 'Roy Thomson Hall'),
    ('157 King St E', 1850, 'St Lawrence Hall'),
    ('130 Queen St W', 1832, 'Osgoode Hall'),
    ('25 King St W', 1931, 'Commerce Court North'),
    ('199 Bay St', 1973, 'Commerce Court West'),
    ('181 Bay St', 1990, 'Brookfield Place'),
    ('1 Yonge St', 1970, 'Toronto Star Building'),
    ('255 Front St W', 1984, 'Convention Centre'),
    ('81 Bay St', 2021, 'CIBC Square'),
    ('1 Spadina Cres', 1875, 'Daniels Building'),
    ("100 Queen's Park", 1914, 'ROM (Crystal 2007)'),
    ('317 Dundas St W', 1918, 'AGO (rebuilt 2008)'),
    ('1 Bloor St E', 2017, 'One Bloor'),
    ('111 Wellesley St W', 1893, 'Legislative Building'),
]
addr_full = {}
for r in csv.DictReader(open(os.path.join(SRC, 'addr.csv'), encoding='utf-8')):
    if r['MUNICIPALITY'] == 'TO':
        try:
            addr_full[r['ADDRESS_FULL'].upper()] = json.loads(r['geometry'])['coordinates'][0]
        except Exception:
            pass
passed = 0
for address, built, label in SPOT_CHECKS:
    lonlat = addr_full.get(address.upper())
    if not lonlat:
        log(f'  ?    {label}: no address point for {address}')
        continue
    pt = shapely.Point(to_utm.transform(*lonlat))
    b_i = fp_tree.query_nearest(pt, max_distance=30)
    if not len(b_i):
        log(f'  ?    {label}: no building near {address}')
        continue
    b_i = b_i[0]
    want = era_of_year(built)
    got = int(era[b_i])
    ok = got == want or (old_year[b_i] and era_of_year(old_year[b_i]) == want)
    passed += bool(ok)
    shown = f'{year[b_i]}' if year[b_i] else ('unknown' if got < 0 else f'era {ERA_STARTS[got]}+')
    if old_year[b_i]:
        shown += f' (original {old_year[b_i]})'
    log(f"  {'ok  ' if ok else 'FAIL'} {label}: built {built}, map says {shown}")
log(f'spot checks: {passed}/{len(SPOT_CHECKS)}')

# --- zoomed-out grid -------------------------------------------------------------
# Buildings shrink below a pixel when zoomed out, so far-out zooms show an 80 m
# grid instead, each cell coloured by the era holding the most footprint area.
GRID = 80
to_wgs = Transformer.from_crs(26917, 4326, always_xy=True)
known = era >= 0
cx = shapely.get_x(fp_pt)[known]
cy = shapely.get_y(fp_pt)[known]
cells = {}
for gx, gy, e, a in zip((cx // GRID).astype(int), (cy // GRID).astype(int), era[known], fp_area[known]):
    acc = cells.setdefault((gx, gy), np.zeros(len(ERA_STARTS)))
    acc[e] += a
# Height mode: each cell's footprint-weighted average height, over every
# building with a height (dated or not).
hcells = {}
has_h = fp_h_own > 0
for gx, gy, h, a in zip((shapely.get_x(fp_pt)[has_h] // GRID).astype(int), (shapely.get_y(fp_pt)[has_h] // GRID).astype(int),
                        fp_h_own[has_h], fp_area[has_h]):
    acc = hcells.setdefault((gx, gy), np.zeros(2))
    acc += (h * a, a)
log('grid cells', len(cells), 'with heights', len(hcells))

# --- write -------------------------------------------------------------------------
tmp = os.path.join(SRC, 'buildings.geojsonl')
with open(tmp, 'w') as out:
    fp_wgs = reproject(fp, 26917, 4326)
    for g, e, y, oy, gs, af, oe, ds, os_, h in zip(fp_wgs, era, year, old_year, guess, after_year, old_era, date_src, old_src, fp_h_own):
        if g.is_empty:
            continue
        props = {'e': int(e)}
        if h > 0:
            props['h'] = int(round(h))  # tallest part, metres
        if e >= 0 and ds:
            props['s'] = int(ds)
        if y:
            props['y'] = int(y)
        if gs:
            props['g'] = 1
        if af and not y:
            props['af'] = int(af)
        # Two dates when the original building's era differs from the
        # current one: drawn as stripes of the older colour.
        if oy and (e < 0 or era_of_year(oy) < e):
            props['oy'] = int(oy)
            props['oe'] = era_of_year(oy)
        elif oe >= 0 and oe < e:
            props['oe'] = int(oe)  # older part known only to an era
        if 'oe' in props and os_:
            props['os'] = int(os_)
        out.write(json.dumps({
            'type': 'Feature',
            'properties': props,
            'tippecanoe': {'layer': 'b', 'minzoom': 13},
            'geometry': shapely.geometry.mapping(shapely.set_precision(g, 1e-6)),
        }, separators=(',', ':')) + '\n')
    for gx, gy in set(cells) | set(hcells):
        x0, y0 = gx * GRID, gy * GRID
        xs, ys = to_wgs.transform([x0, x0 + GRID, x0 + GRID, x0, x0], [y0, y0, y0 + GRID, y0 + GRID, y0])
        cp = {'e': int(cells[gx, gy].argmax()) if (gx, gy) in cells else -1}
        if (gx, gy) in hcells:
            hs, ha = hcells[gx, gy]
            cp['h'] = int(round(hs / ha))
        out.write(json.dumps({
            'type': 'Feature',
            'properties': cp,
            'tippecanoe': {'layer': 'g', 'maxzoom': 13},
            'geometry': {'type': 'Polygon', 'coordinates': [[[round(x, 6), round(y, 6)] for x, y in zip(xs, ys)]]},
        }, separators=(',', ':')) + '\n')

os.makedirs(os.path.dirname(OUT), exist_ok=True)
subprocess.run([
    'tippecanoe', '-o', OUT, '--force',
    '-Z', '10', '-z', '16',
    '--drop-smallest-as-needed', '--coalesce-smallest-as-needed',
    '--simplification=2', '--detect-shared-borders',
    '-P', tmp,
], check=True)
log('wrote', OUT, os.path.getsize(OUT) // 1024, 'KB')
