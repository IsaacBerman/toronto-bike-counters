'use client';

import { useMemo, useState } from 'react';
import { INK } from './speeds';

// Sorting for the page's tables. A column is { key, label, value(row),
// text?, left?, className? }; text columns sort A to Z first, number columns
// highest first. Blanks always go last.
export function useSort(rows, columns, initialKey, initialDir = 'desc') {
  const [sort, setSort] = useState({ key: initialKey, dir: initialDir });
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = col.value(a);
      const y = col.value(b);
      const xb = x == null || Number.isNaN(x);
      const yb = y == null || Number.isNaN(y);
      if (xb || yb) return xb === yb ? 0 : xb ? 1 : -1;
      return sign * (typeof x === 'string' ? x.localeCompare(y) : x - y);
    });
  }, [rows, columns, sort]);
  const onSort = (key) => setSort((s) => (s.key === key
    ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: columns.find((c) => c.key === key)?.text ? 'asc' : 'desc' }));
  return { sorted, sort, onSort };
}

export function SortHeader({ columns, sort, onSort, color }) {
  return (
    <tr style={{ color }}>
      {columns.map((c, i) => {
        const active = sort.key === c.key;
        return (
          <th
            key={c.key}
            aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
            className={`py-1.5 font-bold ${i === 0 ? 'pr-2' : 'px-2'} ${c.left ? 'text-left' : 'text-right'}`}
          >
            <button
              type="button"
              onClick={() => onSort(c.key)}
              className={`inline-flex items-baseline gap-0.5 font-bold hover:underline ${c.left ? '' : 'flex-row-reverse'}`}
              style={{ color: active ? INK : undefined }}
            >
              <span>{c.label}</span>
              <span aria-hidden="true" style={{ visibility: active ? 'visible' : 'hidden', fontSize: '0.8em' }}>
                {sort.dir === 'asc' ? '▲' : '▼'}
              </span>
            </button>
          </th>
        );
      })}
    </tr>
  );
}
