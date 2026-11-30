"""Combine the tallest-buildings list and Wikidata into landmarks.json."""
import json, os, re
from collections import defaultdict
# Types where the date belongs to the building itself, not an organisation.
BUILDING_TYPES = {
    'skyscraper', 'building', 'church building', 'university building', 'house', 'hotel',
    'sports venue', 'stadium', 'arena', 'indoor arena', 'theatre building', 'performing arts building',
    'building complex', 'built structure', 'office building', 'residential building', 'condominium',
    'tower', 'commercial building', 'concert hall', 'cathedral', 'basilica', 'synagogue', 'mosque',
    'castle', 'mansion', 'armoury', 'city hall', 'government building', 'courthouse', 'legislative building',
    'bank building', 'warehouse', 'factory', 'shopping center', 'shopping mall', 'library building',
    'music venue', 'event venue', 'convention center', 'movie theater', 'station building', 'train station building',
    'parish church', 'Anglican church', 'Catholic church building', 'United Church of Canada church',
    'Presbyterian church', 'Baptist church', 'Methodist church', 'Gothic Revival church', 'Romanesque Revival church',
    'apartment building', 'mixed-use building', 'high-rise building', 'observation tower', 'water tower',
    'school building', 'museum building', 'aquarium', 'public aquarium', 'tower block', 'manor house', 'villa', 'heritage building', 'historic house',
}
# Reviewed by hand: the Wikidata date is a founding, business-opening,
# renovation or museum date rather than when the building went up, the
# building is gone, or the date couldn't be confirmed.
EXCLUDE = {
    'Art Gallery of Ontario', 'Knox College', 'Wycliffe College', 'Innis College',
    'Ontario Institute for Studies in Education', 'First Baptist Church', 'First Unitarian Congregation of Toronto',
    'Holy Blossom Temple', 'First Narayever Congregation', 'Adath Israel Congregation', 'Music Gallery',
    'Buddies in Bad Times', 'Russian Youth Theatre', 'Canadian Music Centre', "Lee's Palace", "Hugh's Room Live",
    'Free Times Cafe', 'Horseshoe Tavern', 'El Mocambo', 'The Drake Hotel', 'Redpath Sugar Refinery',
    "Queen's Quay Terminal", 'Park Hyatt Toronto', 'Hot Docs Ted Rogers Cinema', 'Jami Mosque', 'Spadina House',
    'Mackenzie House', 'Lambton House', 'Ashbridge Estate', 'Sunlight Park', 'Old Globe and Mail Building',
    'Gooderham Building', 'Cadbury chocolate factory, Toronto', 'Knox Presbyterian Church',
    'Asbury & West United Church', 'Church of St. Mary Magdalene', "St. Volodymyr's Ukrainian Orthodox Cathedral",
    'Lawrence Allen Centre', 'Q1567534',
}
# Types whose inception is usually the institution's founding, but whose
# opening date is the building's: accepted only with an opening date.
OPENING_ONLY_TYPES = {'public library', 'museum', 'art museum', 'prison', 'fixed construction'}
SKIP_NAME = re.compile(r'station$|line \d|school$|collegiate|institute$', re.I)
b = json.load(open('wd2.json'))['results']['bindings']
items = defaultdict(lambda: {'dates': {}, 'addr': set(), 'h': set(), 'types': set()})
for r in b:
    it = items[r['item']['value']]
    it['label'] = r['itemLabel']['value']
    it['coord'] = r['coord']['value']
    it['dates'].setdefault(r['dateProp']['value'], set()).add(r['date']['value'][:5])
    if 'addr' in r: it['addr'].add(r['addr']['value'])
    if 'height' in r: it['h'].add(float(r['height']['value']))
    if 'typeLabel' in r: it['types'].add(r['typeLabel']['value'])
out = []
for qid, it in items.items():
    ok_type = bool(it['types'] & BUILDING_TYPES) or (bool(it['types'] & OPENING_ONLY_TYPES) and 'opening' in it['dates'])
    if not ok_type or SKIP_NAME.search(it['label']) or it['label'] in EXCLUDE:
        continue
    # Opening date wins; inception is used only when it's the single value.
    ds = it['dates'].get('opening') or it['dates'].get('inception')
    years = sorted({int(d[:4]) for d in ds if re.match(r'\d{4}', d)})
    if len(years) != 1 or not 1793 <= years[0] <= 2026:
        continue
    m = re.match(r'Point\(([-\d.]+) ([-\d.]+)\)', it['coord'])
    out.append({'name': it['label'], 'year': years[0], 'lon': float(m.group(1)), 'lat': float(m.group(2)),
                'addr': sorted(it['addr'])[0].split(',')[0] if it['addr'] else None,
                'height': max(it['h']) if it['h'] else None, 'src': 'wikidata ' + qid.rsplit('/', 1)[1]})
for r in json.load(open('tallest_rows.json')):
    if not r['year'] or r['year'] > 2026 or not (r['addr'] or r['coord']):
        continue
    out.append({'name': r['name'], 'year': r['year'], 'lon': r['coord'][1] if r['coord'] else None,
                'lat': r['coord'][0] if r['coord'] else None, 'addr': r['addr'] or None,
                'height': r['height'], 'src': 'wikipedia tallest list'})
# Iconic buildings Wikidata misses or dates badly, checked by hand: address,
# completion year, and the original building's year where a newer one wraps it.
MANUAL = [
    ('Union Station', '65 Front St W', 1927, None),
    ('Fairmont Royal York', '100 Front St W', 1929, None),
    ('St. Lawrence Hall', '157 King St E', 1850, None),
    ('Rogers Centre', '1 Blue Jays Way', 1989, None),
    ('Scotiabank Arena', '40 Bay St', 1999, None),
    ("Ripley's Aquarium of Canada", '288 Bremner Blvd', 2013, None),
    ('Art Gallery of Ontario', '317 Dundas St W', 2008, 1918),
    ('Royal Ontario Museum', "100 Queen's Park", 2007, 1914),
    ('Royal Conservatory TELUS Centre', '273 Bloor St W', 2009, 1881),
    ('Gooderham Building', '49 Wellington St E', 1892, None),
    ('Royal Alexandra Theatre', '260 King St W', 1907, None),
    ("St. Michael's Cathedral", '65 Bond St', 1848, None),
    ("Cathedral Church of St. James", '106 King St E', 1853, None),
    ('Hockey Hall of Fame (Bank of Montreal)', '30 Yonge St', 1885, None),
    ('University College', "15 King's College Cir", 1859, None),
    ('BMO Field', "170 Princes' Blvd", 2007, None),
    ('Ontario Science Centre', '770 Don Mills Rd', 1969, None),
    ('Sharp Centre for Design', '100 McCaul St', 2004, None),
    ('Bata Shoe Museum', '327 Bloor St W', 1995, None),
    ('Gardiner Museum', "111 Queen's Park", 1984, None),
    ('Toronto Coach Terminal', '610 Bay St', 1931, None),
    ('R. C. Harris Water Treatment Plant', '2701 Queen St E', 1941, None),
    ('St. Lawrence Centre for the Arts', '27 Front St E', 1970, None),
    ('Scarborough Civic Centre', '150 Borough Dr', 1973, None),
    ('Canada Permanent Building', '320 Bay St', 1930, None),
    ('Central Technical School', '725 Bathurst St', 1915, None),
    # Hospitals (opening years from hospital and Infrastructure Ontario releases).
    ('Humber River Hospital', '1235 Wilson Ave', 2015, None),
    ('CAMH Bell Gateway Building', '100 Stokes St', 2012, None),
    ('Bridgepoint Hospital', '1 Bridgepoint Dr', 2013, None),
    ('Mount Sinai Hospital', '600 University Ave', 1974, None),
    ('North York General Hospital', '4001 Leslie St', 1968, None),
    ('Baycrest Jewish Home for the Aged (Posluns Building)', '3560 Bathurst St', 1968, None),
    ('Hospital for Sick Children (Atrium; Black Wing 1951)', '555 University Ave', 1993, 1951),
    # One merged footprint: McLaughlin Pavilion 1935, East Wing 2005,
    # Krembil Discovery Tower 2013.
    ('Toronto Western Hospital (McLaughlin Pavilion 1935 to Krembil Tower 2013)', '399 Bathurst St', 2013, 1935),
]
# Buildings without their own address point, placed by a point inside the
# footprint: (name, year, lon, lat).
MANUAL_POINTS = [
    # Central Technical School's 1960s buildings north of the 1915 main
    # building (ACO Toronto; City heritage report; Wikipedia).
    ('Central Technical School Bathurst Building', 1967, -79.409548, 43.663603),
    ('Central Technical School Art Centre (Macy DuBois)', 1962, -79.408709, 43.664003),
    # Regent Park: the building holding Daniels Spectrum (opened 2012),
    # 585 Dundas St E (Government of Canada release; Wikidata).
    ('Daniels Spectrum building', 2012, -79.36207, 43.65991),
    # CP (John Street) Roundhouse, 1929 (heritage register; TOBuilt).
    ('John Street Roundhouse', 1929, -79.38656, 43.64084),
]
# Buildings dated only to an era, from the City's aerial photos: the year is
# an anchor inside the era, not shown. (name, address, anchor year, note)
MANUAL_ERA = [
    # Kensington Health site: Doctors Hospital tower in the 1999 photo; the
    # southern building finished by 2003; the northern one built 2003-2005.
    ('Kensington Health Centre', '25 Brunswick Ave', 2002),
    ('Kensington Gardens long-term care', '45 Brunswick Ave', 2004),
]
for name, addr, yr in MANUAL_ERA:
    out.append({'name': name, 'year': yr, 'lon': None, 'lat': None, 'addr': addr, 'height': None,
                'src': 'checked by hand', 'original': None, 'approx': True})
for name, yr, lon, lat in MANUAL_POINTS:
    out.append({'name': name, 'year': yr, 'lon': lon, 'lat': lat, 'addr': None, 'height': None,
                'src': 'checked by hand', 'original': None})
for name, addr, yr, orig in MANUAL:
    out.append({'name': name, 'year': yr, 'lon': None, 'lat': None, 'addr': addr, 'height': None,
                'src': 'checked by hand', 'original': orig})
# U of T buildings (uoft_landmarks.py).
if os.path.exists('uoft_landmarks.json'):
    out += json.load(open('uoft_landmarks.json'))
# ACO Toronto TOBuilt (tobuilt_landmarks.py).
if os.path.exists('tobuilt_landmarks.json'):
    out += json.load(open('tobuilt_landmarks.json'))
# Hand-checked entries win, then the Wikipedia lists, then Wikidata.
by = {}
for r in out:
    k = re.sub(r'\W', '', r['name'].lower())
    rank = {'checked by hand': 3, 'wikipedia tallest list': 2, 'wikipedia U of T list': 2, 'ACO Toronto TOBuilt': 1}.get(r['src'], 0)
    if k not in by or rank >= by[k][1]:
        by[k] = (r, rank)
by = {k: v[0] for k, v in by.items()}
# Applied in order, later ones winning: Wikidata, TOBuilt, the Wikipedia
# lists, then entries checked by hand.
RANK = {'checked by hand': 3, 'wikipedia tallest list': 2, 'wikipedia U of T list': 2, 'ACO Toronto TOBuilt': 1}
by = dict(sorted(by.items(), key=lambda kv: RANK.get(kv[1]['src'], 0)))
json.dump(list(by.values()), open('in/landmarks.json', 'w'), indent=0)
print(len(by), 'landmarks;', sum(1 for r in by.values() if r['addr']), 'with address')
