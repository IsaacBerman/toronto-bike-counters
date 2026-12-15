'use client';

import { useMemo, useState } from 'react';
import { INK, INK2, INK3, GRID, pct, fmtDay } from './speeds';
import { Panel, Segmented } from './Sections';
import { useSort, SortHeader } from './SortTable';
import { cameraSignSummary, cameraTimes, atBan } from './cameraData';

const SHOW = 20;

const COLS = [
  { key: 'name', label: 'Camera', text: true, left: true, value: (r) => r.c.name },
  { key: 'ward', label: 'Ward', value: (r) => r.c.ward || null },
  { key: 'removed', label: 'Removed', value: (r) => r.removed },
  { key: 'radius', label: 'Signs within', value: (r) => r.s.radius },
  { key: 'before', label: 'With camera', value: (r) => r.s.before.share },
  { key: 'after', label: 'After', value: (r) => r.s.after.share },
  { key: 'change', label: 'Change', value: (r) => r.change },
];

// Every camera with speed display sign data on its street from both while it
// was up and after, at the smallest distance that has both.
export default function CameraTable({ data, ward, wardNames, onSelect }) {
  const [all, setAll] = useState(false);
  const [which, setWhich] = useState('ban');
  const rows = useMemo(() => data.cameras
    .map((c) => ({ c, s: cameraSignSummary(c, data.school) }))
    .filter((x) => x.s)
    .map((x) => ({ ...x, change: x.s.after.share - x.s.before.share, removed: cameraTimes(x.c).removed, ban: atBan(x.c) })), [data]);
  const filtered = useMemo(() => rows.filter((r) => (!ward || r.c.ward === ward) && (which === 'all' || r.ban)), [rows, ward, which]);
  const { sorted: shown, sort, onSort } = useSort(filtered, COLS, 'change');
  const up = shown.filter((r) => r.change > 0).length;
  const list = all ? shown : shown.slice(0, SHOW);

  return (
    <Panel
      title={`Speed cameras: drivers 10+ km/h over the limit at the nearest speed display signs${ward ? `, Ward ${ward} ${wardNames[ward]}` : ''}`}
      controls={(
        <Segmented
          value={which}
          onChange={setWhich}
          options={[['ban', 'Removed at the ban'], ['all', 'All, including moved earlier']]}
        />
      )}
    >
      <p className="text-xs mb-2" style={{ color: INK3 }}>
        The 12 months before and after each camera came out. Higher after at {up} of {shown.length}.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <SortHeader columns={COLS} sort={sort} onSort={onSort} color={INK3} />
          </thead>
          <tbody>
            {list.map(({ c, s, change, removed }) => (
              <tr
                key={c.key}
                onClick={() => onSelect(c.key, true)}
                className="cursor-pointer hover:bg-[var(--paper)]"
                style={{ borderTop: `1px solid ${GRID}`, color: INK }}
              >
                <td className="py-1.5 pr-2">{c.name}</td>
                <td className="py-1.5 px-2 text-right" style={{ color: INK2 }}>{c.ward || ''}</td>
                <td className="py-1.5 px-2 text-right whitespace-nowrap" style={{ color: INK2 }}>{fmtDay(removed, { year: 'numeric', month: 'short' })}</td>
                <td className="py-1.5 px-2 text-right" style={{ color: INK2 }}>{s.radius} m</td>
                <td className="py-1.5 px-2 text-right">{pct(s.before.share)}</td>
                <td className="py-1.5 px-2 text-right font-bold">{pct(s.after.share)}</td>
                <td className="py-1.5 px-2 text-right font-bold" style={{ color: change > 0 ? '#c2410c' : INK2 }}>
                  {change > 0 ? '+' : change < 0 ? '−' : ''}{(Math.abs(change) * 100).toFixed(1)} pts
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > SHOW && (
        <button type="button" className="dd-btn mt-3" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${shown.length}`}
        </button>
      )}
    </Panel>
  );
}
