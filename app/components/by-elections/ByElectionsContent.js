'use client';

import { useEffect, useId, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  CX, CY, R_TIRE, R_OUT, R_IN, R_HUB, pt, bandPath, SPOKES, TREAD, TOWER, useEased,
} from '../elections/needle';
import {
  RIDINGS, PARTIES, POLLS_CLOSE, colorOf, computeRidingNeedle, prevShares, refreshDelay,
} from '../../lib/by-elections-2026';

const fmt = (n) => Number(n ?? 0).toLocaleString('en-CA');
const pct1 = (v) => `${(v * 100).toFixed(1)}%`;
const clock = (ms) => new Date(ms).toLocaleTimeString('en-CA', { timeZone: 'America/Toronto', hour: 'numeric', minute: '2-digit' });

// The candidate a riding's dial has at over 99% (or the winner once every
// poll is in), or null.
function calledFor(needle) {
  if (!needle || needle.waiting) return null;
  if (needle.allIn) return needle.p >= 0.5 ? needle.a : needle.b;
  if (needle.p >= 0.995) return needle.a;
  if (needle.p <= 0.005) return needle.b;
  return null;
}

// A key's label: the party's short name, or the candidate's surname for
// independents and small parties.
function labelOf(key, candidates) {
  if (PARTIES[key]) return PARTIES[key].short;
  const c = candidates?.find((x) => x.key === key);
  return c?.surname ?? key.replace(/^x:/, '').split(' ').slice(-1)[0];
}

export default function ByElectionsContent() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let timer;
    let alive = true;
    const load = async () => {
      clearTimeout(timer);
      try {
        const res = await fetch('/api/by-election-results');
        const body = await res.json();
        if (!alive) return;
        if (body.error) setError(body.error);
        else { setData(body); setError(null); }
      } catch (e) {
        if (alive) setError(e.message);
      }
      if (alive) timer = setTimeout(load, refreshDelay());
    };
    load();
    // Coming back to the tab checks straight away rather than waiting.
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return (
    <div className="min-h-screen pt-4 pb-10" style={{ background: 'var(--paper)' }}>
      <div className="container mx-auto px-4 max-w-7xl">
        <div className="mb-4">
          <h1 className="dd-title text-4xl sm:text-5xl mb-2" style={{ color: 'var(--ink)' }}>
            December 7 Federal By-elections
          </h1>
          {error && (
            <p className="text-sm" style={{ color: 'var(--accent)' }}>
              {data ? 'Couldn’t refresh just now; showing the last results. ' : ''}{error}
            </p>
          )}
        </div>
        {data?.ridings && <Headline ridings={data.ridings} />}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {/* Races called at over 99% move to the end. */}
          {[...RIDINGS].sort((x, y) => {
            const called = (r) => Boolean(calledFor(data?.ridings?.find((z) => z.num === r.num)?.needle));
            return called(x) - called(y);
          }).map((r) => (
            <RidingCard
              key={r.num}
              riding={r}
              live={data && { ...data.ridings?.find((x) => x.num === r.num), fetchedAt: data.fetchedAt }}
              history={data?.history?.[r.num]}
              loading={!data && !error}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// Every party's votes across the six ridings, its share, and the change
// from 2025. Mid-count, some ridings are further along than others, so the
// 2025 share is weighted the same way: each riding's 2025 result counts in
// proportion to the votes counted there so far. Once every riding is in,
// that's each riding's 2025 result weighted by tonight's turnout.
function Headline({ ridings }) {
  const parties = new Map();
  let total = 0;
  for (const live of ridings) {
    const riding = RIDINGS.find((r) => r.num === live.num);
    const cands = live.candidates ?? [];
    const n = cands.reduce((s, c) => s + c.votes, 0);
    if (!riding || !n) continue;
    total += n;
    const prev = prevShares(riding);
    const add = (key, votes, before) => {
      const p = parties.get(key) ?? { votes: 0, before: 0 };
      p.votes += votes;
      p.before += before;
      parties.set(key, p);
    };
    for (const c of cands) add(PARTIES[c.key] ? c.key : 'other', c.votes, 0);
    for (const [key, share] of Object.entries(prev)) add(PARTIES[key] ? key : 'other', 0, share * n);
  }
  if (!total) return null;
  const rows = [...parties].sort((x, y) => (x[0] === 'other') - (y[0] === 'other') || y[1].votes - x[1].votes);
  const counted = ridings.reduce((s, r) => s + (r.pollsReported ?? 0), 0);
  const polls = ridings.reduce((s, r) => s + (r.polls ?? 0), 0);

  return (
    <div className="mb-4 dd-panel-ruled p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
        <h2 className="dd-title text-lg" style={{ color: 'var(--ink)' }}>All six ridings</h2>
        <p className="text-xs" style={{ color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>
          {fmt(total)} votes counted{polls ? ` · ${fmt(counted)} of ${fmt(polls)} polls` : ''} · change from 2025 in the same ridings
        </p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {rows.map(([key, p]) => {
          const share = p.votes / total;
          const change = share - p.before / total;
          return (
            <div key={key} className="pl-2.5" style={{ borderLeft: `4px solid ${colorOf(key)}` }}>
              <div className="text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>{PARTIES[key]?.short ?? 'Others'}</div>
              <div className="dd-title text-2xl" style={{ color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>{pct1(share)}</div>
              <div className="text-xs" style={{ color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>
                <span className="font-semibold" style={{ color: 'var(--ink-2)' }}>
                  {change >= 0 ? '+' : '−'}{(Math.abs(change) * 100).toFixed(1)}
                </span>
                {' · '}{fmt(p.votes)} votes
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RidingCard({ riding, live, history, loading }) {
  const prev = prevShares(riding);
  const cands = live?.candidates ?? [];
  const total = cands.reduce((s, c) => s + c.votes, 0);
  const sorted = [...cands].sort((x, y) => y.votes - x.votes
    || (prev[y.key] ?? 0) - (prev[x.key] ?? 0));
  const needle = live?.needle;
  const [showAll, setShowAll] = useState(false);
  const winner = calledFor(needle);
  const shown = showAll ? sorted : sorted.slice(0, 3);
  const hidden = sorted.length - 3;
  // The bars' scale: just past the highest share now or in 2025.
  const top = Math.max(0.2, ...sorted.map((c) => (total ? c.votes / total : 0)), ...sorted.map((c) => prev[c.key] ?? 0)) * 1.05;

  return (
    <div className="dd-panel flex flex-col">
      <div className="p-4" style={{ borderBottom: '1px solid var(--line)' }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="dd-title text-xl" style={{ color: 'var(--ink)' }}>{riding.name}</h2>
            <p className="text-xs mt-1" style={{ color: 'var(--ink-3)' }}>{riding.province} · {riding.vacancy}</p>
          </div>
          <div className="text-right text-xs shrink-0" style={{ color: 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>
            <div className="font-semibold" style={{ color: 'var(--ink)' }}>
              {live?.polls ? `${fmt(live.pollsReported)} of ${fmt(live.polls)}` : '—'}
            </div>
            polls reporting
          </div>
        </div>
      </div>

      <div className="p-4 flex-1">
        {loading ? (
          <p className="text-sm" style={{ color: 'var(--ink-3)' }}>Loading results…</p>
        ) : (
          <>
            <Dial riding={riding} needle={needle} candidates={cands} />
            <ul className="mt-3 space-y-2.5">
              {shown.map((c) => {
                const share = total ? c.votes / total : 0;
                const before = prev[c.key];
                const color = colorOf(c.key);
                return (
                  <li key={c.name}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate">
                        <span className="font-semibold" style={{ color: 'var(--ink)' }}>{c.name}</span>
                        {c.key === winner && (
                          <Check size={15} strokeWidth={3} className="inline-block ml-1 -mt-0.5" style={{ color: colorOf(c.key) }} aria-label="Projected winner" />
                        )}
                        <span className="text-xs ml-1.5" style={{ color: 'var(--ink-3)' }}>{PARTIES[c.key]?.short ?? c.party}</span>
                      </span>
                      <span className="shrink-0 text-xs" style={{ color: 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>
                        {fmt(c.votes)} · <span className="font-semibold" style={{ color: 'var(--ink)' }}>{total ? pct1(share) : '–'}</span>
                        {total > 0 && before != null && (
                          <span className="ml-1" title="Change from 2025" style={{ color: 'var(--ink-3)' }}>
                            {share >= before ? '+' : '−'}{(Math.abs(share - before) * 100).toFixed(1)}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="relative h-2.5 mt-1 rounded-sm" style={{ background: 'var(--line)' }}
                      title={before != null ? `2025: ${pct1(before)}` : 'Didn’t run in 2025'}>
                      <div className="absolute inset-y-0 left-0 rounded-sm transition-[width] duration-700"
                        style={{ width: `${(share / top) * 100}%`, background: color }} />
                      {before != null && (
                        <div className="absolute -top-1 -bottom-1 w-0.5" aria-label={`2025: ${pct1(before)}`}
                          style={{ left: `calc(${(before / top) * 100}% - 1px)`, background: 'var(--ink)' }} />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {hidden > 0 && (
              <button type="button" onClick={() => setShowAll((s) => !s)} aria-expanded={showAll}
                className="mt-2 flex items-center gap-1 text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>
                {showAll ? 'Show top 3' : `Show all ${sorted.length} candidates`}
                <ChevronDown size={14} aria-hidden="true" className="transition-transform"
                  style={{ transform: showAll ? 'rotate(180deg)' : undefined }} />
              </button>
            )}
            <div className="flex items-center gap-1.5 mt-2 text-xs" style={{ color: 'var(--ink-3)' }}>
              <span className="inline-block w-0.5 h-3" style={{ background: 'var(--ink)' }} /> 2025 result
              {total > 0 && <span className="ml-auto" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(total)} votes counted</span>}
            </div>
            <NightCharts riding={riding} history={history} live={live} candidates={cands} />
          </>
        )}
      </div>
    </div>
  );
}

// The site's dial (bike wheel, CN Tower pointer), one per riding. The two
// leading candidates keep their sides through the night: whoever did better
// in 2025 on the right.
const LABELS = [[0.025, 'Safe'], [0.5, 'Toss-up'], [0.975, 'Safe']];
const pctText = (p) => (p >= 0.995 ? '>99' : p <= 0.005 ? '<1' : Math.round(p * 100));

function Dial({ riding, needle, candidates }) {
  const gradientId = useId();
  const prev = prevShares(riding);
  const waiting = !needle || needle.waiting;
  const [right, left] = needle
    ? [needle.a, needle.b].sort((x, y) => (prev[y] ?? 0) - (prev[x] ?? 0))
    : [];
  const pRight = waiting ? 0.5 : right === needle.a ? needle.p : 1 - needle.p;
  const angle = useEased((pRight - 0.5) * 180);
  const rColor = colorOf(right);
  const lColor = colorOf(left);
  const leader = pRight >= 0.5 ? right : left;
  const pLeader = Math.max(pRight, 1 - pRight);
  const stops = [[0, lColor, 1], [0.2, lColor, 0.6], [0.4, '#d6d4ca', 1], [0.6, '#d6d4ca', 1], [0.8, rColor, 0.6], [1, rColor, 1]];
  const margin = needle?.projected;

  return (
    <div>
      <svg viewBox="-44 0 408 196" className="w-full max-w-[340px] mx-auto block" role="img"
        aria-label={waiting ? 'Dial waiting for results' : `${labelOf(leader, candidates)} ${pctText(pLeader)}% likely to win`}>
        {SPOKES.map((sp, i) => (
          <line key={i} x1={sp.x0} y1={sp.y0} x2={sp.x1} y2={sp.y1} stroke="var(--ink-3)" strokeOpacity="0.55" strokeWidth="0.8" />
        ))}
        <defs>
          <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1={CX - R_OUT} y1="0" x2={CX + R_OUT} y2="0">
            {stops.map(([gp, color, opacity]) => (
              <stop key={gp} offset={(1 - Math.cos(Math.PI * gp)) / 2} stopColor={color} stopOpacity={opacity} />
            ))}
          </linearGradient>
        </defs>
        <path d={bandPath(0, 1)} fill={`url(#${gradientId})`} fillOpacity={waiting ? 0.35 : 1} />
        <path d={`M${CX - R_TIRE},${CY} A${R_TIRE},${R_TIRE} 0 0 1 ${CX + R_TIRE},${CY}`} fill="none" stroke="#2b2a26" strokeWidth="9" />
        {TREAD.map((t, i) => (
          <line key={i} x1={t.x0} y1={t.y0} x2={t.x1} y2={t.y1} stroke="#57554b" strokeWidth="1.2" />
        ))}
        {LABELS.map(([lp, label], i) => {
          const [x, y] = pt(lp, R_TIRE + 11);
          return (
            <text key={i} x={x} y={y + 4} fontSize="12.5" textAnchor={lp < 0.45 ? 'end' : lp > 0.55 ? 'start' : 'middle'} fill="var(--ink-3)">{label}</text>
          );
        })}
        <text x={CX - (R_OUT + R_IN) / 2} y={CY + 22} fontSize="14" fontWeight="700" textAnchor="middle" fill="var(--ink-2)">{labelOf(left, candidates)}</text>
        <text x={CX + (R_OUT + R_IN) / 2} y={CY + 22} fontSize="14" fontWeight="700" textAnchor="middle" fill="var(--ink-2)">{labelOf(right, candidates)}</text>
        <g transform={`rotate(${angle.toFixed(2)} ${CX} ${CY})`}>
          <path d={TOWER} transform={`translate(${CX},${CY})`} fill={waiting ? 'var(--ink-3)' : 'var(--ink)'} />
        </g>
        <circle cx={CX} cy={CY} r={R_HUB} fill={waiting ? 'var(--ink-3)' : 'var(--ink)'} />
        <circle cx={CX} cy={CY} r="3.5" fill="var(--panel)" />
      </svg>
      {waiting ? (
        <p className="text-sm text-center mt-1" style={{ color: 'var(--ink-2)' }}>Waiting for the first polls.</p>
      ) : (
        <p className="text-center mt-1">
          <span className="dd-title text-xl" style={{ color: 'var(--ink)' }}>
            {labelOf(leader, candidates)} {needle.allIn ? 'wins' : `${pctText(pLeader)}%`}
          </span>
          <span className="text-xs ml-1.5" style={{ color: 'var(--ink-2)', fontVariantNumeric: 'tabular-nums' }}>
            {needle.allIn
              ? `by ${(Math.abs(margin) * 100).toFixed(1)} points, all polls in`
              : `chance of winning · projected +${(Math.abs(margin) * 100).toFixed(1)}`}
          </span>
        </p>
      )}
    </div>
  );
}

// The night's charts, all about the two candidates leading now: their lead
// in the votes counted, the projected final margin, and the leader's chance
// of winning. Each saved count is run back through the model, so the
// projection and chance lines cover the whole night.
function NightCharts({ riding, history, live, candidates }) {
  const needle = live?.needle;
  if (!needle || needle.waiting) return null;
  const { a, b } = needle;

  const counts = (history ?? []).filter((r) => r[0] >= POLLS_CLOSE)
    .map((r) => ({ t: r[0], pollsReported: r[1], polls: r[2], votes: r[3] ?? {} }));
  // The latest count, if the history hasn't caught up to it.
  const nowVotes = Object.fromEntries(candidates.map((c) => [c.key, c.votes]));
  const nowTotal = candidates.reduce((s, c) => s + c.votes, 0);
  const last = counts[counts.length - 1];
  const lastTotal = last ? Object.values(last.votes).reduce((s, v) => s + v, 0) : null;
  if (nowTotal && (!last || last.pollsReported !== live.pollsReported || lastTotal !== nowTotal)) {
    counts.push({ t: Date.parse(live.fetchedAt ?? '') || Date.now(), pollsReported: live.pollsReported, polls: live.polls, votes: nowVotes });
  }

  const rows = counts.map((c) => {
    const total = Object.values(c.votes).reduce((s, v) => s + v, 0);
    const n = computeRidingNeedle(riding, {
      pollsReported: c.pollsReported,
      polls: c.polls,
      candidates: Object.entries(c.votes).map(([key, votes]) => ({ key, votes })),
    });
    // The model reads its own top two at each point; turned around to the
    // pair leading now. A point where someone else was in the top two has
    // no reading for this pair.
    const same = n.a === a && n.b === b;
    const flipped = n.a === b && n.b === a;
    return {
      t: c.t,
      polls: c.pollsReported,
      lead: total ? ((c.votes[a] ?? 0) - (c.votes[b] ?? 0)) / total : 0,
      projected: n.waiting ? null : same ? n.projected : flipped ? -n.projected : null,
      p: n.waiting ? null : same ? n.p : flipped ? 1 - n.p : null,
    };
  });
  if (rows.length < 2) return null;

  const aName = labelOf(a, candidates);
  const bName = labelOf(b, candidates);
  const marginText = (v) => `${v >= 0 ? aName : bName} +${(Math.abs(v) * 100).toFixed(1)}`;
  const chanceText = (p) => (p >= 0.5 ? `${aName} ${pctText(p)}%` : `${bName} ${pctText(1 - p)}%`);
  const sides = { a, b, aName, bName };
  const marginSpan = (vals) => Math.max(0.05, Math.ceil((Math.max(...vals.filter((v) => v != null).map(Math.abs), 0) * 1.1) / 0.05) * 0.05);
  const ptsTicks = (span) => [span, 0, -span].map((v) => ({ v, label: v === 0 ? 'Tie' : `+${Math.round(Math.abs(v) * 100)}` }));
  const leadSpan = marginSpan(rows.map((r) => r.lead));
  const projSpan = marginSpan(rows.map((r) => r.projected));

  // Once a race is called, the charts stop at 11 p.m. (or at the call, if
  // later); the latest count sits on the right, past a dashed line.
  const winner = calledFor(needle);
  let timed = rows;
  let final = null;
  if (winner) {
    const isCalled = (r) => r.p != null && (winner === a ? r.p >= 0.995 : r.p <= 0.005);
    let callAt = rows.length - 1;
    while (callAt > 0 && isCalled(rows[callAt - 1])) callAt--;
    const cut = Math.max(rows[callAt].t, CHART_CUTOFF);
    const keep = rows.filter((r) => r.t <= cut);
    if (keep.length && keep.length < rows.length) {
      timed = keep;
      final = rows[rows.length - 1];
    }
  }

  return (
    <>
      <NightChart title="Chance of winning" rows={timed} final={final} value={(r) => r.p} lo={0} hi={1} mid={0.5}
        ticks={[{ v: 1, label: '100%' }, { v: 0.5, label: '50/50' }, { v: 0, label: '100%' }]}
        sides={sides} text={chanceText} />
      <NightChart title="Projected margin" rows={timed} final={final} value={(r) => r.projected} lo={-projSpan} hi={projSpan} mid={0}
        ticks={ptsTicks(projSpan)} sides={sides} text={marginText} />
      <NightChart title="Lead in votes counted" rows={timed} final={final} value={(r) => r.lead} lo={-leadSpan} hi={leadSpan} mid={0}
        ticks={ptsTicks(leadSpan)} sides={sides} text={marginText} />
    </>
  );
}

const CHART_CUTOFF = Date.parse('2026-12-07T23:00:00-05:00');
const W = 300;
const H = 110;
const M = { l: 30, r: 8, t: 8, b: 18 };

// One line over the night, shaded in the leader's colour above `mid` and the
// runner-up's below. Points with no value break the line.
// With `final` (a called race), `rows` end at the call and `final`, the
// latest count, is drawn on its own past a dashed line on the right.
function NightChart({ title, rows: timedRows, final, value, lo, hi, mid, ticks, sides, text }) {
  const clipId = useId();
  const [hover, setHover] = useState(null);
  const rows = final ? [...timedRows, final] : timedRows;
  const nTimed = timedRows.length;
  const vals = rows.map(value);
  const times = rows.map((r) => r.t);
  const t0 = times[0];
  const t1 = Math.max(times[nTimed - 1], t0 + 60 * 1000);
  const plotW = W - M.l - M.r;
  // The jump to the latest count: a small fixed gap, not to scale.
  const lateW = final ? 0.08 * plotW : 0;
  const cutX = M.l + plotW - lateW;
  const xs = times.map((t, i) => (i < nTimed ? M.l + ((t - t0) / (t1 - t0)) * (plotW - lateW) : W - M.r - 4));
  const y = (v) => M.t + ((hi - Math.min(hi, Math.max(lo, v))) / (hi - lo)) * (H - M.t - M.b);

  // Each unbroken run as its own line and shaded area.
  const runs = [];
  vals.forEach((v, i) => {
    if (v == null || i >= nTimed) return;
    if (i === 0 || vals[i - 1] == null) runs.push([]);
    runs[runs.length - 1].push(i);
  });
  const lineOf = (run) => run.map((i, j) => `${j ? 'L' : 'M'}${xs[i].toFixed(1)},${y(vals[i]).toFixed(1)}`).join('');
  const areaOf = (run) => `${lineOf(run)}L${xs[run[run.length - 1]].toFixed(1)},${y(mid)}L${xs[run[0]].toFixed(1)},${y(mid)}Z`;
  const shown = vals.filter((v) => v != null);
  if (!shown.length) return null;

  const onMove = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - px) < Math.abs(xs[best] - px)) best = i;
    setHover(best);
  };

  return (
    <div className="mt-3 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
      <p className="text-xs font-semibold mb-1" style={{ color: 'var(--ink-2)' }}>{title}</p>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ touchAction: 'pan-y' }}
          onPointerMove={onMove} onPointerDown={onMove}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(null); }}
          role="img" aria-label={`${title} moved from ${text(shown[0])} to ${text(shown[shown.length - 1])}`}>
          <defs>
            <clipPath id={`${clipId}a`}><rect x="0" y="0" width={W} height={y(mid)} /></clipPath>
            <clipPath id={`${clipId}b`}><rect x="0" y={y(mid)} width={W} height={H} /></clipPath>
          </defs>
          {ticks.map(({ v, label }) => (
            <g key={v}>
              <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeDasharray={v === mid ? '3 3' : undefined} />
              <text x={M.l - 4} y={y(v) + 3} fontSize="9" textAnchor="end" fill="var(--ink-3)">{label}</text>
            </g>
          ))}
          <text x={M.l + 3} y={M.t + 9} fontSize="9" fontWeight="700" fill={colorOf(sides.a)}>{sides.aName}</text>
          <text x={M.l + 3} y={H - M.b - 3} fontSize="9" fontWeight="700" fill={colorOf(sides.b)}>{sides.bName}</text>
          {runs.map((run) => (
            <g key={run[0]}>
              <path d={areaOf(run)} fill={colorOf(sides.a)} fillOpacity="0.2" clipPath={`url(#${clipId}a)`} />
              <path d={areaOf(run)} fill={colorOf(sides.b)} fillOpacity="0.2" clipPath={`url(#${clipId}b)`} />
              <path d={lineOf(run)} fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            </g>
          ))}
          {final && (() => {
            const fv = vals[nTimed];
            const pv = vals[nTimed - 1];
            const fy = fv != null ? y(fv) : null;
            return (
              <g>
                <line x1={cutX} x2={cutX} y1={M.t} y2={H - M.b} stroke="var(--ink-3)" strokeDasharray="2 2" />
                {fv != null && pv != null && (
                  <line x1={xs[nTimed - 1]} y1={y(pv)} x2={xs[nTimed]} y2={fy} stroke="var(--ink)" strokeWidth="1.5" strokeDasharray="3 3" />
                )}
                {fv != null && (
                  <>
                    <circle cx={xs[nTimed]} cy={fy} r="3.5" fill="var(--ink)" />
                    <text x={W - M.r} y={fy < M.t + 16 ? fy + 13 : fy - 7} fontSize="9" fontWeight="700" textAnchor="end"
                      fill="var(--ink)" stroke="var(--panel)" strokeWidth="3" paintOrder="stroke">{text(fv)}</text>
                  </>
                )}
              </g>
            );
          })()}
          <text x={M.l} y={H - 4} fontSize="9" fill="var(--ink-3)">{clock(t0)}</text>
          <text x={final ? cutX - 2 : W - M.r} y={H - 4} fontSize="9" textAnchor="end" fill="var(--ink-3)">
            {clock(t1)}
          </text>
          {hover != null && (
            <g>
              <line x1={xs[hover]} x2={xs[hover]} y1={M.t} y2={H - M.b} stroke="var(--ink-3)" />
              {vals[hover] != null && <circle cx={xs[hover]} cy={y(vals[hover])} r="4" fill="var(--ink)" stroke="var(--panel)" strokeWidth="2" />}
            </g>
          )}
        </svg>
        {hover != null && (
          <div className="absolute pointer-events-none text-xs rounded px-2 py-1 whitespace-nowrap"
            style={{
              left: `${(xs[hover] / W) * 100}%`,
              top: 0,
              transform: `translateX(${xs[hover] > W / 2 ? '-105%' : '5%'})`,
              background: 'var(--ink)',
              color: '#fff',
              fontVariantNumeric: 'tabular-nums',
            }}>
            {hover >= nTimed ? 'Latest' : clock(times[hover])} · {vals[hover] != null ? text(vals[hover]) : 'no reading'}
            <div>{fmt(rows[hover].polls)} polls in</div>
          </div>
        )}
      </div>
    </div>
  );
}
