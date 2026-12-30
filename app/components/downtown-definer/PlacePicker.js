'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { normalizeText } from '../../lib/cities-client';

// The neighbourhood pop-up in the "Where is …?" heading. The button keeps the
// Mac OS pop-up face at heading size (.dd-title-select); it opens a panel in
// the same style as the city picker, with a search box over the list, since a
// big city can have a couple of hundred neighbourhoods.
//
// value: the selected key (a slug, `allKey` or `addKey`); ordered: the
// { downtown, drawn, empty } lists from orderPlaces; onSelect(key) for a list
// entry; onAdd(text) to add a neighbourhood, prefilled with what was typed;
// onOpen() when the list opens.
export default function PlacePicker({ label, value, ordered, allAvailable, allKey, addKey, onSelect, onAdd, onOpen }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);

  // Close on a click anywhere else.
  useEffect(() => {
    if (!open) return undefined;
    function onDown(e) {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open]);

  const q = normalizeText(query.trim());

  // Rows to show: headings (not selectable) and items. With no search, the
  // grouped list; with a search, the best matches first, as in the city
  // picker: the name equal to what's typed, then names starting with it, then
  // anything containing it, busiest first within each.
  const rows = useMemo(() => {
    const item = (key, text, extra = {}) => ({ type: 'item', key, text, ...extra });
    if (!q) {
      const out = [];
      if (allAvailable) out.push(item(allKey, 'All neighbourhoods'));
      if (ordered.downtown) out.push(item(ordered.downtown.slug, 'Downtown'));
      if (ordered.drawn.length) {
        out.push({ type: 'heading', text: 'Drawn' });
        for (const p of ordered.drawn) out.push(item(p.slug, p.name, { count: p.count, pending: p.status === 'pending' }));
      }
      if (ordered.empty.length) {
        out.push({ type: 'heading', text: 'No drawings yet' });
        for (const p of ordered.empty) out.push(item(p.slug, p.name));
      }
      out.push(item(addKey, '+ Add a neighbourhood…', { add: true }));
      return out;
    }
    const all = [
      ...(ordered.downtown ? [{ ...ordered.downtown, name: 'Downtown' }] : []),
      ...ordered.drawn,
      ...ordered.empty,
    ];
    const rank = (name) => {
      const n = normalizeText(name);
      if (n === q) return 0;
      if (n.startsWith(q)) return 1;
      if (n.split(/\s+/).some((w) => w.startsWith(q))) return 2;
      return 3;
    };
    const matches = all
      .filter((p) => normalizeText(p.name).includes(q))
      .map((p) => [rank(p.name), p])
      .sort((a, b) => a[0] - b[0] || (b[1].count || 0) - (a[1].count || 0) || a[1].name.localeCompare(b[1].name))
      .map(([r, p]) => ({ r, p }));
    const out = matches.map(({ p }) =>
      item(p.slug, p.name, { count: p.count || 0, pending: p.status === 'pending' })
    );
    if (!matches.some(({ r }) => r === 0)) {
      out.push(item(addKey, `+ Add “${query.trim()}”`, { add: true, addText: query.trim() }));
    }
    return out;
  }, [q, query, ordered, allAvailable, allKey, addKey]);

  const items = rows.filter((r) => r.type === 'item');

  // Keep the highlighted row on the current choice when opening, and on the
  // top match while searching.
  useEffect(() => {
    if (!open) return;
    if (q) setActive(0);
    else setActive(Math.max(0, items.findIndex((r) => r.key === value)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, q]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  function choose(row) {
    setOpen(false);
    setQuery('');
    buttonRef.current?.focus();
    if (row.add) onAdd(row.addText || '');
    else onSelect(row.key);
  }

  function onKeyDown(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (items[active]) choose(items[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
      buttonRef.current?.focus();
    }
  }

  let index = -1;
  return (
    <span ref={rootRef} className="relative inline-block min-w-0 max-w-full">
      <button
        ref={buttonRef}
        type="button"
        className="dd-select dd-title-select"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Neighbourhood: ${label}`}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
      >
        {label}
      </button>

      {open && (
        <div
          // Above the "More maps" menu (z 1100), which sits right under the
          // heading on phones, and above Leaflet's panes and controls (1000).
          className="absolute z-[1200] left-0 mt-1 shadow-lg"
          style={{
            width: 'min(22rem, calc(100vw - 2rem))',
            background: 'var(--panel)',
            border: '1px solid var(--line)',
            borderRadius: '4px',
            // The panel sits inside the <h1>; reset the heading's type.
            fontSize: '1rem',
            fontWeight: 400,
            letterSpacing: 'normal',
            lineHeight: 1.5,
          }}
        >
          <div className="p-2" style={{ borderBottom: '1px solid var(--line)' }}>
            <input
              type="text"
              autoFocus
              placeholder="Search neighbourhoods…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
              className="dd-input w-full"
              role="combobox"
              aria-expanded="true"
              aria-controls="place-picker-list"
              aria-activedescendant={items[active] ? `place-opt-${active}` : undefined}
            />
          </div>
          <div ref={listRef} id="place-picker-list" role="listbox" className="max-h-72 overflow-auto py-1">
            {rows.map((row, i) => {
              if (row.type === 'heading') {
                return (
                  <p key={`h-${row.text}`} className="px-3 pt-2 pb-1 text-xs font-bold" style={{ color: 'var(--ink-3)', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                    {row.text}
                  </p>
                );
              }
              index += 1;
              const n = index;
              const selected = !row.add && row.key === value;
              return (
                <button
                  key={`i-${String(row.key)}-${n}`}
                  id={`place-opt-${n}`}
                  data-index={n}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(n)}
                  onClick={() => choose(row)}
                  className="flex w-full items-center justify-between gap-3 text-left px-3 py-2 text-sm font-semibold"
                  style={{
                    color: row.add ? 'var(--accent)' : 'var(--ink)',
                    background: n === active ? 'rgba(0,0,0,0.05)' : 'transparent',
                    borderTop: row.add && i ? '1px solid var(--line)' : 'none',
                  }}
                >
                  <span className="truncate">
                    {selected && <span aria-hidden="true">✓ </span>}
                    {row.text}
                    {row.pending && <span className="font-normal" style={{ color: 'var(--ink-3)' }}> (new)</span>}
                  </span>
                  {row.count > 0 && (
                    <span className="font-mono font-normal text-xs shrink-0" style={{ color: 'var(--ink-3)' }}>
                      {row.count}
                    </span>
                  )}
                </button>
              );
            })}
            {q && items.length === 1 && items[0].add && (
              <p className="px-3 pb-2 text-sm" style={{ color: 'var(--ink-3)' }}>
                No neighbourhood matches &ldquo;{query.trim()}&rdquo;.
              </p>
            )}
          </div>
        </div>
      )}
    </span>
  );
}
