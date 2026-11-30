"""TOBuilt records (tobuilt.jsonl, from aco_crawl.py) -> tobuilt_landmarks.json
for make_landmarks.py. Facts only: name, street address, year completed.
Source: ACO Toronto TOBuilt, https://www.acotoronto.ca/tobuilt.php"""
import json, re
from collections import Counter
# Not buildings: these land on whatever building is nearest their address
# (the 1851 asylum wall on CAMH).
NOT_BUILDING = {'Monument', 'Bridge', 'Gates', 'Folly', 'Water tank', 'Streetlamp', 'Fence', 'Artwork',
                'Cemetery', 'Wall', 'Dam', 'Flagpole', 'Boardwalk', 'Park', 'Bandshell'}
NOT_BUILDING_NAME = re.compile(r'\b(wall|walls|gates?|fence|monument|statue|cenotaph|bridge|memorial)\b', re.I)
out, why = [], Counter()
for line in open('tobuilt.jsonl'):
    d = json.loads(line)
    if not d.get('address') or d.get('address') == 'Year Completed:':
        why['empty record'] += 1; continue
    if (d.get('status') or '').lower() not in ('completed', ''):
        why['status ' + d['status']] += 1; continue
    if d.get('demolished'):
        why['demolished'] += 1; continue
    if d.get('type') in NOT_BUILDING or (not d.get('type') and NOT_BUILDING_NAME.search(d.get('name') or '')):
        why['not a building'] += 1; continue
    years = [int(y) for y in re.findall(r'\b(1[789]\d\d|20[0-2]\d)\b', d.get('year') or '')]
    if not years:
        why['no year'] += 1; continue
    m = re.match(r'\s*(\d+)[A-Za-z]?(?:\s*-\s*\d+[A-Za-z]?)?\s+(.+)', d['address'])
    if not m:
        why['no street number'] += 1; continue
    out.append({'name': d.get('name'), 'year': years[-1], 'addr': f'{m.group(1)} {m.group(2)}',
                'lon': None, 'lat': None, 'height': None, 'original': None,
                'src': 'ACO Toronto TOBuilt', 'tobuilt_id': d['id']})
    why['kept'] += 1
# Campus and site records (U of T, Black Creek Pioneer Village, the
# Distillery) share one address across many buildings; they can't be placed.
# If every record at a shared address has the same year, that year holds for
# whichever building it lands on (the Roundhouse and its towers, all 1929):
# keep one.
from collections import defaultdict
by_addr = defaultdict(list)
for o in out:
    by_addr[o['addr'].upper()].append(o)
kept = []
for a, os_ in by_addr.items():
    if len(os_) == 1 or len({o['year'] for o in os_}) == 1:
        kept.append(os_[0])
    else:
        why['shared address'] += len(os_)
why['kept'] = len(kept)
out = kept
json.dump(out, open('tobuilt_landmarks.json', 'w'))
print(dict(why))
