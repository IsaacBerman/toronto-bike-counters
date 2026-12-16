'use client';

// A small segmented toggle in the shared Mac OS 8 style (dd-seg), 22px tall so
// it can sit in a line of text. It never wraps: an option can give a `short`
// label that replaces `label` on narrow screens, so the row still fits a phone.
//
// options: [{ key, label, short?, count? }]; value: the selected key, or null
// for none (e.g. while a map selection overrides the filter).
export default function CompactToggle({ options, value, onChange, ariaLabel, className = '' }) {
  return (
    <span
      className={`dd-seg ${className}`}
      role="group"
      aria-label={ariaLabel}
      style={{ flexWrap: 'nowrap', maxWidth: '100%' }}
    >
      {options.map((o) => (
        <button
          key={String(o.key)}
          type="button"
          className="dd-seg-btn"
          style={{ height: 22 }}
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
        >
          {o.short ? (
            <>
              <span className="sm:hidden">{o.short}</span>
              <span className="hidden sm:inline">{o.label}</span>
            </>
          ) : (
            o.label
          )}
          {o.count != null && <span className="font-mono font-normal ml-1.5 opacity-70">{o.count}</span>}
        </button>
      ))}
    </span>
  );
}
