"""U of T buildings with a built year (Wikipedia's List of University of
Toronto buildings), located by address or by their OpenStreetMap building.
Writes uoft_landmarks.json for make_landmarks.py."""
import json, re
from collections import Counter
rows = [r for r in json.load(open('uoft_rows.json')) if r['section'] == 'Current buildings']
dupes = {n for n, c in Counter(r['name'] for r in rows).items() if c > 1}
m = json.load(open('uoft_match.json'))
fuzzy = json.load(open('uoft_fuzzy.json'))
# Fuzzy name matches reviewed by hand and found to be the wrong building, plus
# Mississauga-campus rows (outside Toronto).
REJECT = {
    'Burwash Residence', 'Macdonald-Mowat House', 'Cedar Hall', 'Dogwood Hall', 'Grey Pine Hall', 'Ironwood Hall',
    'Juniper Hall', 'Alumni House', 'Erindale Studio Theatre', 'Forensic Anthropology Field School',
    'Leacock Lane Residence', 'MaGrath Valley Residence', 'McLuhan Court Residence', 'Putnam Place Residence',
    'Schreiberwood Residence', 'Terrence Donnelly Health Sciences Complex', 'Harmony Commons', 'Joan Foley Hall',
}
# St. George buildings OSM didn't match, placed by street address.
ADDRESS = {
    'University of Toronto Schools (371 Bloor Street West)': '371 Bloor St W',
    'Varsity Stadium': '299 Bloor St W',
    'Woodsworth College': '119 St George St',
    'John M. Kelly Library': '113 St Joseph St',
    'Munk School for Global Affairs at the Observatory': '315 Bloor St W',
    'Exam Centre': '255 McCaul St',
    'Dr. Eric Jackman Institute of Child Study': '45 Walmer Rd',
    'Innis College Student Residence': '111 St George St',
}
def years(r):
    ys = [int(y) for y in re.findall(r'\b(1[789]\d\d|20[0-2]\d)\b', r['built'])]
    return ys[-1], (ys[0] if len(ys) > 1 and ys[0] != ys[-1] else None)
out = []
def add(r, **loc):
    if r['name'] in dupes or r['name'] in REJECT:
        return
    y, orig = years(r)
    out.append({'name': r['name'], 'year': y, 'original': orig, 'height': None,
                'src': 'wikipedia U of T list', 'lon': loc.get('lon'), 'lat': loc.get('lat'), 'addr': loc.get('addr'), 'near': 'lon' in loc})
for r in m['addr']:
    add(r, addr=re.sub(r'\s*\(.*', '', r['name']))
for r, o in m['hit'] + fuzzy:
    add(r, lon=o['lon'], lat=o['lat'])
done = {x['name'] for x in out}
for r in m['miss']:
    if r['name'] in ADDRESS and r['name'] not in done:
        add(r, addr=ADDRESS[r['name']])
json.dump(out, open('uoft_landmarks.json', 'w'), indent=0)
print(len(out), 'U of T landmarks;', sum(1 for x in out if x['addr']), 'by address;', sum(1 for x in out if x['original']), 'with two years')
