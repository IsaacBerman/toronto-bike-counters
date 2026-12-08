import { NextResponse } from 'next/server';
import {
  RIDINGS, candidateKey, computeRidingNeedle, refreshDelay,
} from '../../lib/by-elections-2026';
import { recordReadings } from '../../lib/byelection-history';

// Elections Canada's election-night results for the December 7, 2026
// by-elections. Candidates' votes come from its results download (a
// tab-separated file covering every riding); polls reporting only appears on
// each riding's page, so those six pages are read too. The response sits in
// Vercel's edge cache for 30 seconds, so each region asks Elections Canada
// at most twice a minute however many people are watching.
const BASE = 'https://enr.elections.ca';
const DOWNLOAD = `${BASE}/DownloadResults.aspx?lang=e`;
const ridingPage = (ed) => `${BASE}/ElectoralDistricts.aspx?ed=${ed}&lang=e`;

export const dynamic = 'force-dynamic';

const num = (v) => Number(String(v ?? '').replace(/[,\s]/g, '')) || 0;

async function getText(url) {
  const res = await fetch(url, {
    cache: 'no-store',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; results page)' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const bytes = await res.arrayBuffer();
  // UTF-8, unless it doesn't decode cleanly (then Windows-1252).
  const text = new TextDecoder('utf-8').decode(bytes);
  return text.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : text;
}

// Rows: riding number, riding name (en, fr), result type (en, fr), surname,
// middle names, given name, party (en, fr), votes, % votes, rejected ballots,
// total ballots cast.
function parseDownload(text) {
  const updated = text.match(/refreshed on (.+? ET)/)?.[1]?.replace(/\s+/g, ' ') ?? null;
  const ridings = new Map();
  for (const line of text.split(/\r?\n/)) {
    const cols = line.split('\t');
    if (!/^\d{5}$/.test(cols[0]?.trim())) continue;
    const n = Number(cols[0]);
    if (!ridings.has(n)) ridings.set(n, { type: cols[3]?.trim(), ballots: 0, candidates: [] });
    const r = ridings.get(n);
    const c = {
      surname: cols[5]?.trim(),
      given: cols[7]?.trim(),
      name: [cols[7], cols[6], cols[5]].map((s) => s?.trim()).filter(Boolean).join(' '),
      party: cols[8]?.trim(),
      votes: num(cols[10]),
    };
    c.key = candidateKey(c);
    r.candidates.push(c);
    r.ballots = Math.max(r.ballots, num(cols[13]));
  }
  return { updated, ridings };
}

// "Polls Reporting: 1 of 225 (0.44 %)"
function parsePolls(html) {
  const text = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const m = text.match(/Polls Reporting:\s*([\d,]+)\s*of\s*([\d,]+)/i);
  return m ? { pollsReported: num(m[1]), polls: num(m[2]) } : null;
}

// The last polls count read for each riding, used if its page fails once.
const lastPolls = new Map();
let lastGood = null;

export async function GET() {
  const ttl = Math.max(1, Math.floor(refreshDelay() / 1000));
  const headers = { 'Cache-Control': `public, max-age=0, s-maxage=${ttl}, stale-while-revalidate=5` };
  try {
    const [download, ...pages] = await Promise.all([
      getText(DOWNLOAD),
      ...RIDINGS.map((r) => getText(ridingPage(r.ed)).catch((e) => {
        console.error('riding page', r.ed, e.message);
        return null;
      })),
    ]);
    const { updated, ridings } = parseDownload(download);
    if (!ridings.size) throw new Error('results file had no rows');

    const out = RIDINGS.map((r, i) => {
      const live = ridings.get(r.num) ?? { candidates: [], ballots: 0 };
      const polls = (pages[i] && parsePolls(pages[i])) ?? lastPolls.get(r.num) ?? { pollsReported: 0, polls: 0 };
      lastPolls.set(r.num, polls);
      const data = { ...polls, type: live.type, ballots: live.ballots, candidates: live.candidates };
      return { num: r.num, ...data, needle: computeRidingNeedle(r, data) };
    });

    const body = { fetchedAt: new Date().toISOString(), updated, ridings: out };
    // The night's history, for the lead charts. A database hiccup costs the
    // charts, never the results.
    try {
      body.history = await Promise.race([
        recordReadings(out.map((r) => ({
          num: r.num,
          pollsReported: r.pollsReported,
          polls: r.polls,
          total: r.candidates.reduce((s, c) => s + c.votes, 0),
          votes: Object.fromEntries(r.candidates.map((c) => [c.key, c.votes])),
          p: r.needle.waiting ? null : r.needle.p,
          a: r.needle.waiting ? null : r.needle.a,
        }))),
        new Promise((_, reject) => setTimeout(() => reject(new Error('history timed out')), 3000)),
      ]);
    } catch (e) {
      console.error('byelection history', e);
      body.history = lastGood?.history ?? null;
    }
    lastGood = body;
    return NextResponse.json(body, { headers });
  } catch (e) {
    console.error('elections canada feed', e);
    return NextResponse.json(lastGood ?? { error: `Couldn't reach Elections Canada's results (${e.message}).` }, {
      headers: { 'Cache-Control': `public, max-age=0, s-maxage=${Math.min(ttl, 30)}, stale-while-revalidate=5` },
    });
  }
}
