import json, re
w = json.load(open('uoft.json'))['parse']['wikitext']
def unlink(s):
    s = re.sub(r'<ref[^>]*/>|<ref.*?</ref>', '', s, flags=re.S)
    s = re.sub(r'\[\[(?:[^|\]]*\|)?([^\]]*)\]\]', r'\1', s)
    s = re.sub(r'\{\{[^}]*\}\}', '', s)
    s = re.sub(r'<[^>]+>', ' ', s)
    return ' '.join(s.split())
rows = []
section = ''
for part in re.split(r'(\n==+[^=]+==+)', w):
    if part.startswith('\n=='):
        section = part.strip('=\n ')
        continue
    for table in re.findall(r'\{\|.*?\n\|\}', part, flags=re.S):
        hdr = [unlink(h.split('|')[-1]).lower() for h in re.findall(r'^!(.*)$', table.split('\n|-')[0], flags=re.M)]
        if 'built' not in hdr:
            continue
        for row in table.split('\n|-')[1:]:
            cells = [c.strip() for c in re.split(r'\n\|', '\n' + row.split('\n', 1)[-1])][1:]
            rec = dict(zip(hdr, cells))
            yr = re.findall(r'\b(1[789]\d\d|20[0-2]\d)\b', unlink(rec.get('built', '')))
            if not yr:
                continue
            rows.append({'name': unlink(rec.get('name', '')), 'code': unlink(rec.get('building code', '')).strip('[]'),
                         'built': unlink(rec.get('built', '')), 'year': int(yr[-1]), 'section': section})
json.dump(rows, open('uoft_rows.json', 'w'), indent=0)
from collections import Counter
print(len(rows), 'rows with a year'); print(Counter(r['section'] for r in rows))
for r in rows[:5] + rows[60:65]: print(r)
