"""TOBuilt records (tobuilt.jsonl, from aco_crawl.py) -> tobuilt_landmarks.json
for make_landmarks.py. Facts only: name, street address, year completed.
Source: ACO Toronto TOBuilt, https://www.acotoronto.ca/tobuilt.php"""
import json, re
from collections import Counter
out, why = [], Counter()
for line in open('tobuilt.jsonl'):
    d = json.loads(line)
    if not d.get('address') or d.get('address') == 'Year Completed:':
        why['empty record'] += 1; continue
    if (d.get('status') or '').lower() not in ('completed', ''):
        why['status ' + d['status']] += 1; continue
    if d.get('demolished'):
        why['demolished'] += 1; continue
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
json.dump(out, open('tobuilt_landmarks.json', 'w'))
print(dict(why))
