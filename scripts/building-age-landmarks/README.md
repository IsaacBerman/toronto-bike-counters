Builds landmarks.json for scripts/build-building-age.py: notable Toronto
buildings with a known completion year.

1. Wikipedia's "List of tallest buildings in Toronto" (address, coordinates,
   height, year):

       curl "https://en.wikipedia.org/w/api.php?action=parse&page=List_of_tallest_buildings_in_Toronto&prop=wikitext&format=json&formatversion=2" -o tallest.json
       python parse_tallest.py          # -> tallest_rows.json

2. Wikidata items in Toronto with an English Wikipedia article and an opening
   or inception date (query in wikidata.rq):

       curl -H "Accept: application/sparql-results+json" --data-urlencode "query@wikidata.rq" https://query.wikidata.org/sparql -o wd2.json

3. U of T buildings: Wikipedia's "List of University of Toronto buildings"
   (built years), located by address or by matching names to OpenStreetMap
   buildings:

       curl "https://en.wikipedia.org/w/api.php?action=parse&page=List_of_University_of_Toronto_buildings&prop=wikitext&format=json&formatversion=2" -o uoft.json
       python parse_uoft.py             # -> uoft_rows.json
       python match_uoft.py             # needs osm_campus.json, osm_utsc.json (see its docstring)
       python uoft_landmarks.py         # -> uoft_landmarks.json

4. ACO Toronto's TOBuilt database (https://www.acotoronto.ca/tobuilt.php,
   "An Open Source Database"; facts only, credited on the page):

       python aco_crawl.py              # ~19,200 pages, polite, resumable -> tobuilt.jsonl
       python tobuilt_landmarks.py      # completed, dated, with a street number -> tobuilt_landmarks.json

5. Combine, keeping only building types, dropping the entries reviewed by hand
   as wrong (EXCLUDE), and adding hand-checked iconic buildings (MANUAL):

       python make_landmarks.py         # -> in/landmarks.json

The build places each landmark by address (or by a coordinate inside the
footprint), checks listed heights against the massing, and writes every match
to landmarks_review.csv for review.
