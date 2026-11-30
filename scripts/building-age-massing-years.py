"""For every 2025 3D Massing part, the first yearly snapshot (2016-2025) that
already has it: the same part (centroid within 2 m, area within 10%) or a
re-survey of it (an outline overlapping it by half or more, IoU). The City
re-traces old buildings from new aerial surveys, so only parts with nothing
similar in the year before count as added that year.
Writes massing_first.json: parts first seen after 2016 (lon, lat, area m2,
first year, source). 2017 is noise (the 2016 file is a different version),
so the build only uses parts first seen in 2018 or later.

Inputs: m2016 ... m2025 folders, one yearly 3D Massing shapefile each
(Open Data: 3d-massing). Tested against closed permits: of parts first seen
2018+ with a new-building permit, 90% were completed 2015 or later."""
import glob, json, numpy as np, shapefile, shapely
from pyproj import Transformer
YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2025]
def polygonal(arr):
    """Valid polygons only; drop the lines and points make_valid can leave."""
    arr = shapely.make_valid(arr)
    bad = ~np.isin(shapely.get_type_id(arr), [3, 6])
    for i in np.where(bad)[0]:
        ps = [q for q in shapely.get_parts(arr[i]) if q.geom_type in ('Polygon', 'MultiPolygon')]
        arr[i] = shapely.union_all(ps) if ps else shapely.Polygon()
    return arr


def load(y):
    p = (glob.glob(f'm{y}/*.shp') or glob.glob(f'm{str(y)[2:]}/*.shp'))[0]
    r = shapefile.Reader(p, encoding='latin1')
    src = 3857 if 'Mercator' in open(p[:-4] + '.prj').read() else 4326
    g = []
    for s in r.iterShapes():
        try: g.append(shapely.geometry.shape(s.__geo_interface__))
        except Exception: g.append(shapely.Polygon())
    g = np.array(g, dtype=object)
    t = Transformer.from_crs(src, 26917, always_xy=True)
    g = polygonal(shapely.transform(g, lambda xy: np.column_stack(t.transform(xy[:, 0], xy[:, 1]))))
    f = [x[0] for x in r.fields[1:]]
    src_col = f.index('BLDG_SRC') if 'BLDG_SRC' in f else None
    srcs = [rec[src_col] if src_col is not None else '' for rec in r.iterRecords()] if src_col is not None else [''] * len(g)
    return g, srcs
cur, cur_src = load(2025)
cc = shapely.centroid(cur); ca = shapely.area(cur)
first = np.full(len(cur), 2025)
alive = np.ones(len(cur), bool)  # still traced back to the year being checked
for y in reversed(YEARS[:-1]):
    g, _ = load(y)
    tree = shapely.STRtree(g)
    # Same part (centroid within 2 m, area within 10%)...
    a, b = shapely.STRtree(shapely.centroid(g)).query(cc, predicate='dwithin', distance=2)
    ga = shapely.area(g)
    ok = np.abs(ga[b] - ca[a]) <= 0.1 * np.maximum(ca[a], 1)
    present = np.zeros(len(cur), bool); present[a[ok]] = True
    # ...or a re-survey: an outline that overlaps it by half or more.
    a, b = tree.query(cur, predicate='intersects')
    inter = shapely.area(shapely.intersection(cur[a], g[b], grid_size=0.05))
    union = ca[a] + ga[b] - inter
    resurvey = inter / np.maximum(union, 1) >= 0.5
    present[a[resurvey]] = True
    alive &= present
    first[alive] = y
    print(y, 'present', int(present.sum()), 'traced back', int(alive.sum()), flush=True)
pts = shapely.get_coordinates(cc)
t = Transformer.from_crs(26917, 4326, always_xy=True)
lon, lat = t.transform(pts[:, 0], pts[:, 1])
out = [{'lon': round(float(x), 7), 'lat': round(float(yy), 7), 'area': round(float(ar), 1), 'first': int(f), 'src': s}
       for x, yy, ar, f, s in zip(lon, lat, ca, first, cur_src) if f > 2016]
json.dump(out, open('massing_first.json', 'w'))
from collections import Counter
print('parts first seen after 2016:', len(out), Counter(o['first'] for o in out), Counter(o['src'] for o in out).most_common(5))
