'use client';

import { useEffect, useState } from 'react';

export const dynamic = 'force-dynamic';

// Matches the site's default display: title-case, trimmed at the 2nd comma.
function deriveDisplay(name) {
  const parts = (name || '').split(',');
  const trimmed = parts.length > 2 ? parts.slice(0, 2).join(',') : name || '';
  return trimmed
    .toLowerCase()
    .split(/(\s|-)/)
    .map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1) : p))
    .join('');
}

function formatStamp(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('en-CA', {
    timeZone: 'America/Toronto',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// The two crons are ~6h and ~18h apart, so anything past a day without a
// capture means both of a day's attempts went missing — the failure mode that
// went unnoticed for three days in August 2026.
const STALE_AFTER_HOURS = 26;

function hoursSince(ts) {
  return ts ? (Date.now() - new Date(ts).getTime()) / 36e5 : null;
}

// Slow-zone ingest health. Two questions, in order of how often they matter:
// is the record current, and what did the recent runs actually do. A run that
// never happened leaves no row, so the missing-days list is the part that
// catches a cron that stopped firing — the log alone can't show an absence.
function IngestPanel({ ingest, cell }) {
  if (!ingest) return null;
  if (ingest.error) {
    return (
      <div className="dd-panel" style={{ padding: '14px', marginBottom: '18px' }}>
        <p className="dd-kicker" style={{ marginBottom: '8px' }}>Slow-zone ingest</p>
        <p style={{ fontSize: '13px', color: 'var(--accent)' }}>Could not load: {ingest.error}</p>
      </div>
    );
  }

  const { runs = [], missingDays = [], lastSnapshot } = ingest;
  const age = hoursSince(lastSnapshot?.captured_at);
  const stale = age == null || age > STALE_AFTER_HOURS;

  return (
    <div className="dd-panel" style={{ padding: '14px', marginBottom: '18px' }}>
      <p className="dd-kicker" style={{ marginBottom: '8px' }}>Slow-zone ingest</p>

      <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', fontSize: '14px', marginBottom: '10px' }}>
        <span>
          Latest snapshot <strong>{lastSnapshot?.day || 'none'}</strong>
          {lastSnapshot?.zone_total != null && <> · {lastSnapshot.zone_total} zones</>}
        </span>
        <span style={{ color: stale ? 'var(--accent)' : 'var(--ink-2)' }}>
          captured <strong>{formatStamp(lastSnapshot?.captured_at)}</strong>
          {age != null && <> ({Math.round(age)}h ago)</>}
          {stale && ' — stale, check the cron'}
        </span>
        <span style={{ color: 'var(--ink-2)' }}>TTC page said {lastSnapshot?.as_of || '—'}</span>
      </div>

      {missingDays.length > 0 && (
        <p style={{ fontSize: '13px', color: 'var(--accent)', marginBottom: '10px' }}>
          <strong>{missingDays.length} day{missingDays.length === 1 ? '' : 's'} with no snapshot:</strong>{' '}
          <span style={{ fontFamily: 'monospace' }}>{missingDays.join(', ')}</span>
        </p>
      )}

      {runs.length === 0 ? (
        <p style={{ fontSize: '13px', color: 'var(--ink-3)' }}>
          No runs logged yet — the run log starts recording from its first ingest after deploy.
        </p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {['Ran at', 'Source', 'Result', 'Day', 'TTC as of', 'Rows', 'Zones', 'ms'].map((h) => (
                  <th key={h} style={{ ...cell, fontWeight: 700 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.map((r, i) => (
                <tr key={`${r.ran_at}-${i}`}>
                  <td style={cell}>{formatStamp(r.ran_at)}</td>
                  <td style={{ ...cell, color: 'var(--ink-2)' }}>{r.source}</td>
                  <td style={{ ...cell, color: r.ok ? 'var(--ink)' : 'var(--accent)' }}>
                    {r.ok ? 'ok' : `failed: ${r.error || 'unknown'}`}
                  </td>
                  <td style={{ ...cell, fontFamily: 'monospace' }}>{r.day || '—'}</td>
                  <td style={{ ...cell, color: 'var(--ink-2)' }}>{r.as_of || '—'}</td>
                  <td style={cell}>{r.row_count ?? '—'}</td>
                  <td style={cell}>{r.zone_total ?? '—'}</td>
                  <td style={{ ...cell, color: 'var(--ink-3)' }}>{r.duration_ms ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Neighbourhoods ("Define the Neighbourhoods"): what visitors added, what's
// pending or hidden, and every place with drawings. Hide takes a place out of
// the dropdown (its link stops working too); merge folds a duplicate into the
// right one and remembers the old name as an alias.
function PlacesPanel({ places, busy, act, cell }) {
  const [filter, setFilter] = useState('');
  const [names, setNames] = useState({});
  const [targets, setTargets] = useState({});
  const f = filter.trim().toLowerCase();
  const shown = f
    ? places.filter((p) => p.city_slug.includes(f) || p.name.toLowerCase().includes(f) || p.slug.includes(f))
    : places;
  const pending = places.filter((p) => p.status === 'pending').length;

  return (
    <div className="dd-panel" style={{ padding: '14px', marginBottom: '18px' }}>
      <p className="dd-kicker" style={{ marginBottom: '8px' }}>
        Neighbourhoods · {places.length} listed · {pending} pending
      </p>
      <input
        className="dd-input"
        placeholder="Filter neighbourhoods…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        style={{ width: '100%', maxWidth: '360px', marginBottom: '10px' }}
      />
      <div style={{ overflowX: 'auto', maxHeight: '480px', overflowY: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {['City', 'Name', 'Slug', 'Kind', 'Status', 'Drawings', 'Merge into (city/slug)', ''].map((h) => (
                <th key={h} style={{ ...cell, fontWeight: 700 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id}>
                <td style={{ ...cell, fontFamily: 'monospace', color: 'var(--ink-2)' }}>{p.city_slug}</td>
                <td style={cell}>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <input
                      className="dd-input"
                      style={{ fontSize: '13px', padding: '4px 8px', width: '170px' }}
                      value={names[p.id] ?? p.name}
                      onChange={(e) => setNames((n) => ({ ...n, [p.id]: e.target.value }))}
                    />
                    {names[p.id] != null && names[p.id] !== p.name && (
                      <button className="dd-btn dd-btn-primary" disabled={busy} onClick={() => act({ action: 'place-rename', id: p.id, name: names[p.id] })}>
                        Save
                      </button>
                    )}
                  </div>
                  {p.aliases?.length > 0 && (
                    <div style={{ fontSize: '11px', color: 'var(--ink-3)', marginTop: '2px' }}>also: {p.aliases.join(', ')}</div>
                  )}
                </td>
                <td style={{ ...cell, fontFamily: 'monospace', color: 'var(--ink-2)' }}>
                  <a href={`/downtown-definer/${p.city_slug}/${p.slug}`} target="_blank" rel="noreferrer">{p.slug}</a>
                </td>
                <td style={cell}>{p.kind}</td>
                <td style={{ ...cell, color: p.status === 'visible' ? 'var(--ink)' : 'var(--accent)' }}>{p.status}</td>
                <td style={cell}>{p.drawings}</td>
                <td style={cell}>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <input
                      className="dd-input"
                      style={{ fontSize: '13px', padding: '4px 8px', width: '170px' }}
                      placeholder={`${p.city_slug}/…`}
                      value={targets[p.id] ?? ''}
                      onChange={(e) => setTargets((t) => ({ ...t, [p.id]: e.target.value }))}
                    />
                    <button
                      className="dd-btn dd-btn-ghost"
                      disabled={busy || !(targets[p.id] || '').includes('/')}
                      onClick={() => act({ action: 'place-merge', from: p.id, to: targets[p.id].trim() }, `Merge "${p.name}" into ${targets[p.id]}?`)}
                    >
                      Merge
                    </button>
                  </div>
                </td>
                <td style={cell}>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {p.status !== 'visible' && (
                      <button className="dd-btn dd-btn-ghost" disabled={busy} onClick={() => act({ action: 'place-status', id: p.id, status: 'visible' })}>
                        Show
                      </button>
                    )}
                    {p.status !== 'hidden' && (
                      <button className="dd-btn dd-btn-ghost" disabled={busy} onClick={() => act({ action: 'place-status', id: p.id, status: 'hidden' })}>
                        Hide
                      </button>
                    )}
                    <button
                      className="dd-btn dd-btn-ghost"
                      disabled={busy}
                      onClick={() => act({ action: 'place-delete', id: p.id }, `Delete "${p.name}" and its ${p.drawings} drawing(s)? This cannot be undone.`)}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Table columns that can be sorted, in display order.
const SORT_COLUMNS = [
  { key: 'name', label: 'Name (stored)', value: (c) => c.name || '' },
  { key: 'display', label: 'Display name (shown to users)', value: (c) => c.label || deriveDisplay(c.name) },
  { key: 'slug', label: 'Slug', value: (c) => c.slug },
  { key: 'submissions', label: 'Subs', numeric: true, value: (c) => Number(c.submissions) || 0 },
  { key: 'live', label: 'Live subs', numeric: true, value: (c) => Number(c.live_submissions) || 0 },
  { key: 'subway', label: 'Subway subs', numeric: true, value: (c) => Number(c.subway_submissions) || 0 },
];

export default function AdminPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [mergeFrom, setMergeFrom] = useState('');
  const [mergeTo, setMergeTo] = useState('');
  const [notice, setNotice] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [sort, setSort] = useState({ key: 'submissions', dir: 'desc' });

  async function load() {
    setError(null);
    try {
      const res = await fetch('/api/admin', { cache: 'no-store' });
      if (!res.ok) throw new Error(`Failed to load (${res.status})`);
      setData(await res.json());
    } catch (e) {
      setError(String(e.message || e));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function act(body, confirmMsg) {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      setNotice(JSON.stringify(json));
      await load();
    } catch (e) {
      setNotice(`Error: ${e.message || e}`);
    } finally {
      setBusy(false);
    }
  }

  const cities = data?.cities || [];
  const f = filter.trim().toLowerCase();
  const filtered = f
    ? cities.filter((c) => c.slug.includes(f) || (c.name || '').toLowerCase().includes(f))
    : cities;
  const column = SORT_COLUMNS.find((col) => col.key === sort.key) || SORT_COLUMNS[3];
  const shown = [...filtered].sort((a, b) => {
    const x = column.value(a);
    const y = column.value(b);
    const cmp = column.numeric ? x - y : String(x).localeCompare(String(y));
    return sort.dir === 'asc' ? cmp : -cmp;
  });
  // Text columns start A to Z, counts start biggest first; clicking again flips.
  function sortBy(col) {
    setSort((s) =>
      s.key === col.key
        ? { key: col.key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
        : { key: col.key, dir: col.numeric ? 'desc' : 'asc' }
    );
  }

  const cell = { padding: '6px 10px', borderBottom: '1px solid var(--line)', textAlign: 'left', fontSize: '13px' };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--paper)', padding: '32px 16px' }}>
      <div style={{ maxWidth: '1100px', margin: '0 auto' }}>
        <h1 className="dd-title" style={{ fontSize: '28px', color: 'var(--ink)', marginBottom: '4px' }}>
          Admin
        </h1>
        <p style={{ color: 'var(--ink-2)', fontSize: '14px', marginBottom: '20px' }}>
          Define the Neighbourhoods — cities, neighbourhoods & submissions · slow-zone ingest health
        </p>

        {error && <p style={{ color: 'var(--accent)' }}>{error}</p>}

        {data && (
          <>
            <div className="dd-panel" style={{ padding: '14px', marginBottom: '18px', display: 'flex', gap: '24px', flexWrap: 'wrap', fontSize: '14px' }}>
              <span><strong>{data.stats.city_count}</strong> cities</span>
              <span><strong>{data.stats.submission_count}</strong> submissions</span>
              <span><strong>{data.stats.live_submission_count ?? 0}</strong> live submissions</span>
              <span><strong>{data.stats.subway_submission_count ?? 0}</strong> subway lines</span>
              <span>DB <strong>{data.stats.database_mb} MB</strong></span>
              <span>submissions table <strong>{data.stats.submissions_mb} MB</strong></span>
            </div>

            <IngestPanel ingest={data.ingest} cell={cell} />

            <PlacesPanel places={data.places || []} busy={busy} act={act} cell={cell} />

            <div className="dd-panel" style={{ padding: '14px', marginBottom: '18px' }}>
              <p className="dd-kicker" style={{ marginBottom: '8px' }}>Merge (moves submissions from all three tools, deletes source)</p>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                <input className="dd-input" placeholder="from slug" value={mergeFrom} onChange={(e) => setMergeFrom(e.target.value)} />
                <span style={{ color: 'var(--ink-3)' }}>→</span>
                <input className="dd-input" placeholder="to slug" value={mergeTo} onChange={(e) => setMergeTo(e.target.value)} />
                <button
                  className="dd-btn dd-btn-primary"
                  disabled={busy || !mergeFrom.trim() || !mergeTo.trim()}
                  onClick={() => act({ action: 'merge', from: mergeFrom.trim(), to: mergeTo.trim() }, `Merge ${mergeFrom} → ${mergeTo}?`)}
                >
                  Merge
                </button>
              </div>
            </div>

            {notice && (
              <p style={{ fontSize: '13px', color: 'var(--ink-2)', marginBottom: '12px', fontFamily: 'monospace' }}>{notice}</p>
            )}

            <input
              className="dd-input"
              placeholder="Filter cities…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              style={{ width: '100%', maxWidth: '360px', marginBottom: '12px' }}
            />

            <div className="dd-panel" style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {SORT_COLUMNS.map((col) => (
                      <th
                        key={col.key}
                        style={{ ...cell, fontWeight: 700, cursor: 'pointer', userSelect: 'none', verticalAlign: 'bottom' }}
                        onClick={() => sortBy(col)}
                        aria-sort={sort.key === col.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        {col.label}
                        <span style={{ color: sort.key === col.key ? 'var(--ink)' : 'var(--ink-3)', marginLeft: '4px' }}>
                          {sort.key === col.key ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
                        </span>
                      </th>
                    ))}
                    <th style={{ ...cell, fontWeight: 700 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.id}>
                      <td style={cell}>{c.name}</td>
                      <td style={cell}>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                          <input
                            className="dd-input"
                            style={{ fontSize: '13px', padding: '4px 8px', width: '180px' }}
                            placeholder={deriveDisplay(c.name)}
                            value={drafts[c.slug] ?? c.label ?? ''}
                            onChange={(e) => setDrafts((d) => ({ ...d, [c.slug]: e.target.value }))}
                          />
                          <button
                            className="dd-btn dd-btn-primary"
                            disabled={busy}
                            onClick={() =>
                              act({ action: 'edit', slug: c.slug, label: drafts[c.slug] ?? c.label ?? '' })
                            }
                          >
                            Save
                          </button>
                        </div>
                      </td>
                      <td style={{ ...cell, fontFamily: 'monospace', color: 'var(--ink-2)' }}>{c.slug}</td>
                      <td style={cell}>{c.submissions}</td>
                      <td style={cell}>{c.live_submissions ?? 0}</td>
                      <td style={cell}>{c.subway_submissions ?? 0}</td>
                      <td style={cell}>
                        <button
                          className="dd-btn dd-btn-ghost"
                          disabled={busy}
                          onClick={() => act({ action: 'delete', slug: c.slug }, `Delete "${c.name}" and its ${c.submissions} submission(s)? This cannot be undone.`)}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
