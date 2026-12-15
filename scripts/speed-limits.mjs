// Posted speed limits for every street segment the City's by-law lists.
//
// Toronto Municipal Code Chapter 950 lists limits as "street, between X and
// Y, limit": Schedule 35 for limits set street by street, and Schedule 45
// (Part 2) for the 30 km/h neighbourhood areas. Each entry is laid onto the
// Toronto Centreline by walking the street from where it meets X to where it
// meets Y. Repealed entries are skipped; where entries overlap, the one that
// took effect last wins.
import fs from 'node:fs';

const SCHEDULES = new Set(['950-35', '950-45B']);
// How far from its one found cross street an entry that couldn't be laid
// leaves the street unknown, in km.
const NEAR_KM = 3;
const LOCAL_TYPES = new Set(['Local', 'Laneway', 'Pending', 'Access Road']);

// The by-law file is one JSON object of about 1 GB, too big to parse whole.
// Walks it and hands back each entry of its "value" array.
export async function eachBylawEntry(file, onEntry) {
  const stream = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 });
  let depth = 0;
  let inString = false;
  let escaped = false;
  let parts = null;
  for await (const chunk of stream) {
    let start = parts ? 0 : -1;
    for (let i = 0; i < chunk.length; i += 1) {
      const ch = chunk.charCodeAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === 92) escaped = true; // backslash
        else if (ch === 34) inString = false; // quote
        continue;
      }
      if (ch === 34) { inString = true; continue; }
      if (ch === 123 || ch === 91) { // { [
        depth += 1;
        if (depth === 3 && ch === 123) { parts = []; start = i; }
      } else if (ch === 125 || ch === 93) { // } ]
        depth -= 1;
        if (depth === 2 && parts) {
          parts.push(chunk.slice(start, i + 1));
          const text = parts.join('');
          parts = null;
          start = -1;
          onEntry(text);
        }
      }
    }
    if (parts && start >= 0) parts.push(chunk.slice(start));
  }
}

// The speed limit entries that are in force.
export async function readSpeedRules(file) {
  const rules = [];
  await eachBylawEntry(file, (text) => {
    const m = text.match(/"templateId":"(950-[0-9A-Z]+)"/);
    if (!m || !SCHEDULES.has(m[1])) return;
    const r = JSON.parse(text);
    if (r.latestRegulationActionByStatus === 'Repealed') return;
    const field = (re) => r.tableData?.find((x) => re.test(x.key));
    const highway = field(/^Highway$/);
    const between = field(/^Between$/);
    const speed = Number(field(/Speed/)?.value);
    if (!highway?.value || !between?.value || !Number.isFinite(speed) || speed < 10 || speed > 100) return;
    rules.push({
      schedule: m[1],
      street: highway.value,
      linearId: highway.linearId ?? null,
      between: between.value,
      limit: speed,
      since: r.latestRegulationActionEffectiveDate || '',
    });
  });
  return rules;
}

// "Yonge Street and a point 100 metres north of Church Street" -> the two
// cross streets. Offsets are dropped: the limit runs to the cross street.
// END stands for the street's own dead end or the City limit; a whole-street
// entry gives [END, END].
export const END = Symbol('end');
export function crossStreets(between) {
  if (/^(?:the\s+)?entire\s+length/i.test(between.trim())) return [END, END];
  const clean = (s) => {
    const t = s.replace(/\([^)]*\)/g, ' ')
      .replace(/^(?:a\s+)?point\s+(?:approximately\s+)?[\d.,]+\s*(?:m|metres?)\s+(?:further\s+)?[a-z/]+(?:\s+(?:and|or)\s+[a-z]+)?(?:\s+of\s+|$)/i, '')
      .split(/\s+\/\s+/)[0]
      .replace(/^(?:the\s+)?(?:north|south|east|west)\s+(?:side|limit)\s+of\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t || /\bend\b|city limit|limit of the city|^the\s+(?:north|south|east|west)\w*\s+limit/i.test(t)) return END;
    return t;
  };
  // "Hullmar Drive (south intersection) and Hullmar Drive (north
  // intersection)": a loop, between its two junctions with the street.
  const loop = /\(\s*\w+\s+intersection\s*\)/i.test(between);
  const parts = between.split(/\s+and\s+/i);
  if (parts.length !== 2) return null;
  const pair = parts.map(clean);
  if (pair.some((x) => x !== END && /^a\s+point/i.test(x))) return null;
  // "a point 50m north of X and X": a stub running from X to its end.
  if (pair[0] !== END && pair[0] === pair[1]) return loop ? pair : [pair[0], END];
  return pair;
}

// segments: [{ id, nameId, name, type, from, to, cs }], names already
// normalised; cs (the line's points) is optional.
// Returns limits: Map centreline id -> { limit, schedule, since }, and the
// names of streets with an entry that couldn't be laid.
export function layLimits(rules, segments, normStreet) {
  const byNameId = new Map();
  const byName = new Map();
  const atNode = new Map();
  for (const s of segments) {
    if (s.nameId) (byNameId.get(s.nameId) || byNameId.set(s.nameId, []).get(s.nameId)).push(s);
    (byName.get(s.name) || byName.set(s.name, []).get(s.name)).push(s);
    for (const n of [s.from, s.to]) (atNode.get(n) || atNode.set(n, []).get(n)).push(s);
  }
  const allNames = [...byName.keys()];
  // "lakeshore blvd w" -> "lake shore blvd w": the same name with spaces out.
  const compact = new Map();
  for (const n of allNames) {
    const k = n.replace(/\s+/g, '');
    if (!compact.has(k)) compact.set(k, []);
    compact.get(k).push(n);
  }
  // Where each intersection is, for leaving a failed entry's stretch blank.
  const nodeAt = new Map();
  for (const x of segments) {
    if (!x.cs?.length) continue;
    nodeAt.set(x.from, x.cs[0]);
    nodeAt.set(x.to, x.cs[x.cs.length - 1]);
  }
  const km = (p, q) => Math.hypot((p[0] - q[0]) * 80.4, (p[1] - q[1]) * 111.1);
  // A name as written -> centreline names it could mean, as in the build's
  // locate(): exact, then with a direction, then any type on the same base.
  const variants = (raw) => {
    const a = normStreet(raw);
    if (byName.has(a)) return [a];
    const squeezed = compact.get(a.replace(/\s+/g, ''));
    if (squeezed) return squeezed;
    const dirs = ['e', 'w', 'n', 's'].map((d) => `${a} ${d}`).filter((n) => byName.has(n));
    if (dirs.length) return dirs;
    const base = a.includes(' ') ? a.slice(0, a.lastIndexOf(' ')) : a;
    return base.length > 3 ? allNames.filter((n) => n.slice(0, n.lastIndexOf(' ')) === base) : [];
  };

  const out = new Map();
  const setLimit = (seg, rule) => {
    const have = out.get(seg.id);
    if (!have || rule.since >= have.since) out.set(seg.id, { limit: rule.limit, schedule: rule.schedule, since: rule.since });
  };
  let laid = 0;
  let missed = 0;
  // Streets with an entry that couldn't be laid: elsewhere on them, a blank
  // may be that entry rather than the default.
  const missedStreets = new Set();
  const missedSegments = new Set();
  for (const rule of rules) {
    const pair = crossStreets(rule.between);
    let street = (rule.linearId && byNameId.get(rule.linearId))
      || variants(rule.street).flatMap((n) => byName.get(n));
    // The neighbourhood areas are local streets only. Some list a local piece
    // that shares its name with an arterial ("Scarlett Rd, entire length").
    if (rule.schedule === '950-45B') street = street.filter((x) => LOCAL_TYPES.has(x.type));
    const onStreet = new Set(street.map((s) => s.id));
    // An entry that can't be laid leaves its stretch unknown. When one of its
    // cross streets was found, that's the street within NEAR_KM of it; when
    // neither was, the whole street.
    const miss = (found = []) => {
      missed += 1;
      if (!found.length) {
        for (const x of street) missedStreets.add(x.name);
        missedStreets.add(normStreet(rule.street));
        return;
      }
      const at = found.map((n) => nodeAt.get(n)).filter(Boolean);
      for (const x of street) {
        const ends = [nodeAt.get(x.from), nodeAt.get(x.to)].filter(Boolean);
        if (!at.length || ends.some((e) => at.some((p) => km(e, p) < NEAR_KM))) missedSegments.add(x.id);
      }
    };
    if (!pair || !street.length) { miss(); continue; }
    const nodesOf = (cross) => {
      const names = new Set(variants(cross));
      const hits = new Set();
      for (const s of street) {
        for (const n of [s.from, s.to]) {
          if ((atNode.get(n) || []).some((o) => !onStreet.has(o.id) && names.has(o.name))) hits.add(n);
        }
      }
      return hits;
    };
    // The street's dead ends: nodes no other segment touches, or failing
    // that, where this street stops.
    const ends = () => {
      const nodes = street.flatMap((x) => [x.from, x.to]);
      const dead = nodes.filter((n) => atNode.get(n).length === 1);
      if (dead.length) return new Set(dead);
      const count = new Map();
      for (const n of nodes) count.set(n, (count.get(n) || 0) + 1);
      return new Set([...count].filter(([, c]) => c === 1).map(([n]) => n));
    };
    if (pair[0] === END && pair[1] === END) {
      laid += 1;
      for (const seg of street) setLimit(seg, rule);
      continue;
    }
    let A = pair[0] === END ? ends() : nodesOf(pair[0]);
    let B = pair[1] === END ? ends() : nodesOf(pair[1]);
    if (pair[0] === pair[1]) {
      // A loop: from one junction to the other.
      const [first, ...rest] = A;
      A = new Set([first]);
      B = new Set(rest);
    }
    if (!A.size || !B.size) { miss([...A, ...B]); continue; }
    // Walk the street from every A node until a B node turns up.
    const prev = new Map([...A].map((n) => [n, null]));
    let queue = [...A];
    let found = null;
    let steps = 0;
    while (queue.length && !found && steps < 400) {
      steps += 1;
      const next = [];
      for (const n of queue) {
        if (B.has(n) && !A.has(n)) { found = n; break; }
        for (const s of atNode.get(n) || []) {
          if (!onStreet.has(s.id)) continue;
          const m = s.from === n ? s.to : s.from;
          if (prev.has(m)) continue;
          prev.set(m, [n, s]);
          next.push(m);
        }
      }
      queue = next;
    }
    if (!found) { miss([...A, ...B]); continue; }
    laid += 1;
    for (let n = found; prev.get(n); n = prev.get(n)[0]) setLimit(prev.get(n)[1], rule);
  }
  return { limits: out, laid, missed, missedStreets, missedSegments };
}
