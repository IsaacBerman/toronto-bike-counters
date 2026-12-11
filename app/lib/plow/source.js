// Reads the City's PlowTO feeds (the ArcGIS layers behind
// toronto.ca/.../winter-maintenance/plowto/).
//
// The City publishes no history. Each route type has three layers holding a
// rolling 24-hour snapshot of road centreline segments, one row per segment
// with the time of its most recent pass:
//   _view_0 = serviced 0–4 h ago, _view_1 = 4–12 h ago, _view_2 = 12–24 h ago.
// A segment serviced again moves back to _view_0 with a new DATETIME, so an
// earlier pass is lost unless something polls before it's replaced. That's
// why the ingest runs hourly.

const BASE = 'https://services3.arcgis.com/b9WvedVPoizGfvfD/arcgis/rest/services';

// Our name -> the City's layer prefix. These are the layers the public PlowTO
// map loads. (Its "Cycle_Route" layers duplicate "Cycling_Route".)
export const ROUTE_TYPES = {
  plow: 'TS_PlowTOG2_Plow_Route_view',
  salt: 'TS_PlowTOG2_Salt_Route_view',
  sidewalk: 'TS_PlowTOG2_Sidewalk_Route_view',
  cycle: 'TS_PlowTOG2_Cycling_Route_view',
};

const VEHICLES = `${BASE}/TS_PlowTOGT_Vehicles_view/FeatureServer/0`;
const CONTRACT_AREAS = `${BASE}/COTGEO_WINTER_CONTRACT_AREA/FeatureServer/0`;

async function query(layerUrl, params) {
  const body = new URLSearchParams({ f: 'json', ...params });
  const res = await fetch(`${layerUrl}/query`, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`${layerUrl}: HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`${layerUrl}: ${json.error.message} ${json.error.details || ''}`);
  return json;
}

// Every row of a layer, paging past maxRecordCount (2000).
async function queryAll(layerUrl, params) {
  const out = [];
  for (let offset = 0; ; offset += 2000) {
    const json = await query(layerUrl, {
      orderByFields: 'OBJECTID',
      resultOffset: String(offset),
      resultRecordCount: '2000',
      ...params,
    });
    out.push(...json.features);
    if (!json.exceededTransferLimit && json.features.length < 2000) return out;
  }
}

const layerUrl = (type, bucket) => `${BASE}/${ROUTE_TYPES[type]}_${bucket}/FeatureServer/0`;

/**
 * Passes from the current snapshot, without geometry. `buckets` picks which
 * of the 0–4 h / 4–12 h / 12–24 h layers to read; the hourly run reads the
 * first two (12 h of overlap absorbs late or missed runs).
 */
export async function fetchPasses(buckets = [0, 1]) {
  const jobs = [];
  for (const type of Object.keys(ROUTE_TYPES)) {
    for (const b of buckets) {
      jobs.push(
        queryAll(layerUrl(type, b), {
          where: '1=1',
          outFields: 'CENTRELINE_ID,DATETIME,ZONEID',
          returnGeometry: 'false',
        }).then((rows) =>
          rows
            .map(({ attributes: a }) => ({
              type,
              centrelineId: a.CENTRELINE_ID,
              servicedAt: a.DATETIME,
              zoneId: a.ZONEID,
            }))
            .filter((p) => p.centrelineId != null && p.servicedAt != null)
        )
      );
    }
  }
  return (await Promise.all(jobs)).flat();
}

/**
 * Geometry (WGS84 GeoJSON) for the given centreline IDs, looked up in the
 * layers of `type`. Returns Map<centrelineId, geometry>.
 */
export async function fetchGeometries(type, ids, buckets = [0, 1, 2]) {
  const found = new Map();
  let todo = [...new Set(ids)];
  for (const b of buckets) {
    for (let i = 0; i < todo.length; i += 200) {
      const chunk = todo.slice(i, i + 200);
      const json = await query(layerUrl(type, b), {
        where: `CENTRELINE_ID IN (${chunk.join(',')})`,
        outFields: 'CENTRELINE_ID',
        returnGeometry: 'true',
        outSR: '4326',
        geometryPrecision: '6',
        f: 'geojson',
      });
      for (const f of json.features || []) {
        const id = f.properties?.CENTRELINE_ID;
        if (id != null && f.geometry && !found.has(id)) found.set(id, f.geometry);
      }
    }
    todo = todo.filter((id) => !found.has(id));
    if (!todo.length) break;
  }
  return found;
}

/** The 12 winter-maintenance contract areas as a GeoJSON FeatureCollection. */
export async function fetchContractAreas() {
  const json = await query(CONTRACT_AREAS, {
    where: '1=1',
    outFields: 'TOA_CONTRACT_AREA,DISTRICT',
    returnGeometry: 'true',
    outSR: '4326',
    maxAllowableOffset: '0.0002',
    geometryPrecision: '5',
    f: 'geojson',
  });
  return json;
}

/**
 * Vehicle counts by type: how many are reporting, and how many are moving.
 * The feed has no timestamp, so parked or stale units count as "reporting";
 * speed > 0 is the only sign a vehicle is actually out working.
 */
export async function fetchFleet() {
  const stats = (where) =>
    query(VEHICLES, {
      where,
      groupByFieldsForStatistics: 'type',
      outStatistics: JSON.stringify([
        { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' },
      ]),
    }).then((j) => Object.fromEntries(j.features.map((f) => [f.attributes.type, f.attributes.n])));
  const [all, moving] = await Promise.all([stats('1=1'), stats('speed > 0')]);
  const fleet = {};
  for (const t of Object.keys(all)) fleet[t] = { total: all[t], moving: moving[t] || 0 };
  return fleet;
}
