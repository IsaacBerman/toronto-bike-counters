import json, re
w = json.load(open('tallest.json'))['parse']['wikitext']
def unlink(s):
    s = re.sub(r'\[\[(?:[^|\]]*\|)?([^\]]*)\]\]', r'\1', s)
    s = re.sub(r'<ref[^>]*/>|<ref.*?</ref>', '', s, flags=re.S)
    s = re.sub(r'<[^>]+>', ' ', s)
    return ' '.join(s.split())
def coord(s):
    m = re.search(r'\{\{[Cc]oord\|([^}]*)\}\}', s)
    if not m: return None
    p = m.group(1).split('|')
    try:
        if p[1].replace('.','').replace('-','').isdigit() and len(p) > 1 and p[1] not in 'NS' and re.match(r'-?\d', p[2] if len(p)>2 else 'x') is None:
            return float(p[0]), float(p[1])
        if re.match(r'-?\d+\.\d+$', p[0]) and re.match(r'-?\d+\.\d+$', p[1]):
            return float(p[0]), float(p[1])
        # d|m|s|N|d|m|s|W  or d|m|N|d|m|W
        i = next(k for k, x in enumerate(p) if x in ('N', 'S'))
        lat = sum(float(x) / 60**j for j, x in enumerate(p[:i]))
        rest = p[i+1:]
        k = next(k for k, x in enumerate(rest) if x in ('E', 'W'))
        lon = sum(float(x) / 60**j for j, x in enumerate(rest[:k]))
        return lat, -lon if rest[k] == 'W' else lon
    except Exception:
        return None
rows = []
for table in re.findall(r'\{\| class="wikitable.*?\n\|\}', w, flags=re.S):
    header = re.findall(r'^!(.*)$', table.split('|-')[0], flags=re.M)
    hdr = [unlink(re.sub(r'^[^[|]*\|(?!\])', '', h)).lower() for h in header]
    if 'year' not in ' '.join(hdr) or 'name' not in ' '.join(hdr):
        continue
    for row in table.split('\n|-')[1:]:
        cells = [c.strip() for c in re.split(r'\n\|', '\n' + row.split('\n', 1)[1] if '\n' in row else '')][1:]
        if len(cells) < len(hdr) - 1:
            continue
        rec = dict(zip(hdr, cells))
        name = unlink(rec.get('name', ''))
        loc_raw = rec.get('location', '') or rec.get('address', '')
        yr = re.search(r'\b(1[89]\d\d|20[0-3]\d)\b', unlink(rec.get('year', '') or rec.get('year completed', '')))
        h = re.search(r'convert\|([\d.]+)\|m', rec.get(next((k for k in hdr if k.startswith('height')), 'x'), ''))
        addr = unlink(re.sub(r'\{\{[Cc]oord.*?\}\}', '', loc_raw))
        rows.append({'name': name, 'addr': addr, 'coord': coord(loc_raw), 'year': int(yr.group(1)) if yr else None,
                     'height': float(h.group(1)) if h else None})
seen = set(); out = []
for r in rows:
    if r['name'] in seen or not r['year']: continue
    seen.add(r['name']); out.append(r)
json.dump(out, open('tallest_rows.json', 'w'), indent=0)
print(len(out), 'rows; with coord', sum(1 for r in out if r['coord']), '; with address', sum(1 for r in out if r['addr']))
for r in out[:6] + out[-4:]: print(r)
