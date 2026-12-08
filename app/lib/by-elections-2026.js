// The six federal by-elections of December 7, 2026: which ridings, their 2025
// results (the markers on each candidate's bar), and the needle's estimate.
// Kept free of React so the API route can run the model too.

// `num` is the riding's Elections Canada number (the results file's first
// column); `ed` is the id Elections Canada's results site uses in its riding
// page URLs, which is where polls reporting comes from.
//
// 2025 results are the April 28, 2025 general election, from the Wikipedia
// riding pages (which cite Elections Canada). Brantford–Brant South was
// Brantford–Brant South–Six Nations in 2025, on the same boundaries.
export const RIDINGS = [
  {
    num: 35095, ed: 2474, name: 'Scarborough North', province: 'Ontario',
    vacancy: 'Shaun Chen (Liberal) resigned',
    prev: [
      ['Shaun Chen', 'Liberal', 29418],
      ['Gurmit Sandhu', 'Conservative', 15487],
      ['Karishma Manji', 'NDP', 1827],
    ],
  },
  {
    num: 35015, ed: 2393, name: 'Brantford–Brant South', province: 'Ontario',
    vacancy: 'Larry Brock (Conservative) resigned',
    prev: [
      ['Larry Brock', 'Conservative', 34501],
      ["Joy O'Donnell", 'Liberal', 27032],
      ['Anne Gajerski-Cauley', 'NDP', 2410],
      ['Karleigh Csordas', 'Green', 1110],
      ['Nicholas Xenos', "People's", 392],
      ['Mike Clancy', 'Independent', 148],
      ['Leslie Bory', 'Independent', 120],
      ['Clo Marie', 'Independent', 80],
    ],
  },
  {
    num: 24037, ed: 2336, name: 'Laurier–Sainte-Marie', province: 'Quebec',
    vacancy: 'Steven Guilbeault (Liberal) resigned',
    prev: [
      ['Steven Guilbeault', 'Liberal', 27286],
      ['Nimâ Machouf', 'NDP', 9856],
      ['Emmanuel Lapierre', 'Bloc', 8079],
      ['Mathieu Fournier', 'Conservative', 4796],
      ['Dylan Perceval-Maxwell', 'Green', 1452],
      ['Michel Labelle', 'Marxist–Leninist', 269],
      ['Eugène Duplessis', "People's", 253],
      ['Chantal Poulin', 'Rhinoceros', 195],
      ['Adrien Welsh', 'Communist', 115],
      ['Simon-Pierre Lauzon', 'Independent', 62],
      ['Dimitri Mourkes', 'Independent', 38],
    ],
  },
  {
    num: 24065, ed: 2365, name: 'Rosemont–La Petite-Patrie', province: 'Quebec',
    vacancy: 'Alexandre Boulerice (elected NDP, later Independent) resigned',
    prev: [
      ['Alexandre Boulerice', 'NDP', 24358],
      ['Jean-Sébastien Vallée', 'Liberal', 18757],
      ['Olivier Gignac', 'Bloc', 10864],
      ['Laetitia Tchatat', 'Conservative', 4073],
      ['Benoît Morham', 'Green', 1368],
    ],
  },
  {
    num: 24066, ed: 2366, name: 'Saint-Hyacinthe–Bagot–Acton', province: 'Quebec',
    vacancy: 'Simon-Pierre Savard-Tremblay (elected Bloc, later Independent) resigned',
    prev: [
      ['Simon-Pierre Savard-Tremblay', 'Bloc', 25447],
      ['Mélanie Bédard', 'Liberal', 19504],
      ['Gaëtan Deschênes', 'Conservative', 10431],
      ['Raymonde Plamondon', 'NDP', 1373],
      ['Martin Grenier', 'Green', 800],
      ['Sylvain Pariseau', "People's", 431],
    ],
  },
  {
    num: 47014, ed: 2528, name: 'Yorkton–Melville', province: 'Saskatchewan',
    vacancy: 'Cathay Wagantall (Conservative) resigned',
    prev: [
      ['Cathay Wagantall', 'Conservative', 28702],
      ['Luke Guimond', 'Liberal', 5338],
      ['Michaela Krakowetz', 'NDP', 2034],
      ['Valerie Brooks', 'Green', 713],
      ['Alec Guggenmos', 'Libertarian', 226],
    ],
  },
];

// Earliest poll close: 8 p.m. Eastern, in Saskatchewan. Ontario and Quebec
// close at 9:30. The charts start here.
export const POLLS_CLOSE = Date.parse('2026-12-07T20:00:00-05:00');
// The page and the API's edge cache refresh every 30 seconds through the
// night, then hourly once the count has long finished.
export const LIVE_UNTIL = Date.parse('2026-12-08T06:00:00-05:00');
export const LIVE_INTERVAL_MS = 30 * 1000;
export const IDLE_INTERVAL_MS = 60 * 60 * 1000;
export const refreshDelay = (now = Date.now()) => (now < LIVE_UNTIL ? LIVE_INTERVAL_MS : IDLE_INTERVAL_MS);

// Parties as short keys, with names and colours. The results file spells
// them out ("NDP-New Democratic Party", "People's Party - PPC").
export const PARTIES = {
  LPC: { short: 'Liberal', color: '#d71920' },
  CPC: { short: 'Conservative', color: '#1a4782' },
  NDP: { short: 'NDP', color: '#f37021' },
  BQ: { short: 'Bloc', color: '#33b2cc' },
  GPC: { short: 'Green', color: '#3d9b35' },
  PPC: { short: "People's", color: '#4e2e8d' },
};
export const OTHER_COLOR = '#8a887c';

export function partyKey(party) {
  const p = String(party ?? '').toLowerCase();
  if (p.startsWith('liberal') || p.startsWith('libéral')) return 'LPC';
  if (p.startsWith('conservative') || p.startsWith('conservateur')) return 'CPC';
  if (p.startsWith('ndp') || p.startsWith('npd')) return 'NDP';
  if (p.startsWith('bloc')) return 'BQ';
  if (p.startsWith('green') || p.startsWith('parti vert')) return 'GPC';
  if (p.startsWith("people's") || p.includes('ppc')) return 'PPC';
  return null;
}

const personKey = (name) => `x:${String(name).trim().toLowerCase().replace(/\s+/g, ' ')}`;

// A key per candidate: the party for the six main ones, otherwise the
// candidate's name (independents and small parties), so the same person
// matches their 2025 run. `given` and `surname` come from the results file.
export const candidateKey = (c) => partyKey(c.party) ?? personKey(c.given ? `${c.given} ${c.surname}` : c.name);

export const colorOf = (key) => PARTIES[key]?.color ?? OTHER_COLOR;

// Each candidate's 2025 share in the same riding, by key.
export function prevShares(riding) {
  const total = riding.prev.reduce((s, [, , v]) => s + v, 0);
  const out = {};
  for (const [name, party, votes] of riding.prev) {
    const key = partyKey(party) ?? personKey(name);
    out[key] = (out[key] ?? 0) + votes / total;
  }
  return out;
}

// Standard normal CDF (Abramowitz & Stegun 7.1.26).
function phi(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * The leader's chance of winning one riding.
 *
 * `a` and `b` are the two leading candidates in the count so far (or the top
 * two from 2025 before any votes). The margin in the polls still to report is
 * estimated from the margin in the polls counted, pulled toward the 2025
 * margin between the same two parties as if 2025 were a few polls' worth of
 * evidence. By-elections stray far from general elections, so that pull is
 * weak and fades quickly. Doubt comes from how much polls differ from one
 * another, and from the polls counted first not being typical of the rest
 * (advance polls, for one, often report late). Progress is measured in polls,
 * as Elections Canada reports it; advance polls are bigger than the rest,
 * which this ignores.
 *
 * `live` is { pollsReported, polls, candidates: [{ key, votes }] }.
 * Returns { waiting, a, b, p, projected, counted, share, allIn }, where p is
 * a's chance and margins are a minus b as shares of the vote.
 */
export function computeRidingNeedle(riding, live) {
  const prev = prevShares(riding);
  const cands = [...(live?.candidates ?? [])].sort((x, y) => y.votes - x.votes);
  const total = cands.reduce((s, c) => s + c.votes, 0);
  if (!total || cands.length < 2) {
    const [a, b] = Object.entries(prev).sort((x, y) => y[1] - x[1]).map(([k]) => k);
    return { waiting: true, a, b, p: 0.5 };
  }
  const a = cands[0].key;
  const b = cands[1].key;
  const counted = (cands[0].votes - cands[1].votes) / total;
  const polls = live.polls || 0;
  const n = Math.max(live.pollsReported || 0, 0.5);
  const allIn = polls > 0 && live.pollsReported >= polls;
  const f = polls > 0 ? Math.min(1, n / polls) : 0.01;
  if (allIn) {
    return { waiting: false, a, b, p: counted > 0 ? 1 : counted < 0 ? 0 : 0.5, projected: counted, counted, share: 1, allIn };
  }

  const PRIOR_POLLS = 4; // 2025's weight, in polls
  const POLL_SPREAD = 0.25; // how much one poll's margin differs from another's
  // How far the polls still out could vote from the ones counted. We don't
  // know which polls are in (one end of the riding, advance polls or not),
  // so this is kept wide: 20 points of margin.
  const EARLY_BIAS = 0.2;
  const prior = (prev[a] ?? 0) - (prev[b] ?? 0);
  const rest = (n * counted + PRIOR_POLLS * prior) / (n + PRIOR_POLLS);
  const projected = f * counted + (1 - f) * rest;
  const left = Math.max(1, polls - n);
  const sigma = Math.hypot(
    (1 - f) * POLL_SPREAD / Math.sqrt(n + PRIOR_POLLS),
    (1 - f) * POLL_SPREAD / Math.sqrt(left),
    (1 - f) * EARLY_BIAS,
  ) + 0.002;
  return { waiting: false, a, b, p: phi(projected / sigma), projected, counted, share: f, allIn };
}
