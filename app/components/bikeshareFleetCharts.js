// bikeshareFleetCharts.js
'use client';

import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import useCompactChart from '../lib/useCompactChart';

// One series per chart, so one hue throughout — the classic-bike blue from the
// trip-type pairs, which clears 3:1 on the white panel.
const COLOR = '#006fa9';

// Built by dash.raccoon.bike/scripts/build_bikeshare_fleet.py from the City's
// trip-level archives. Columnar: one entry per whole month in each array.
let fleetPromise = null;
function loadFleet() {
  if (!fleetPromise) {
    fleetPromise = fetch('/bikeshare-fleet.json')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return fleetPromise;
}

function monthLabel(key) {
  const [y, mo] = key.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function daysInMonth(key) {
  const [y, mo] = key.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

function SingleTooltip({ active, payload, label, unit, digits }) {
  if (!active || !payload || !payload.length) return null;
  const v = payload[0].value;
  return (
    <div className="bg-white p-3 border border-gray-300 rounded-lg shadow-lg font-sans" style={{ zIndex: 9999 }}>
      <p className="font-semibold text-gray-800 text-sm mb-1">{label}</p>
      <p className="text-sm text-gray-800">
        <span className="font-semibold">
          {v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}
        </span>
        <span className="ml-1 text-gray-600">{unit}</span>
      </p>
    </div>
  );
}

function MonthlyBars({ data, dataKey, yLabel, unit, digits = 0 }) {
  const compact = useCompactChart();
  const interval = Math.max(0, Math.floor(data.length / (compact ? 7 : 14)));
  const tick = digits
    ? (v) => v.toFixed(1)
    : (v) => (v >= 1000 ? `${(v / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k` : v);
  return (
    <ResponsiveContainer width="100%" height={320}>
      <BarChart
        data={data}
        margin={compact ? { top: 10, right: 4, left: 0, bottom: 60 } : { top: 10, right: 20, left: 20, bottom: 60 }}
        barCategoryGap={compact ? '6%' : '10%'}
      >
        <CartesianGrid stroke="#e5e3da" vertical={false} />
        <XAxis dataKey="label" angle={-45} textAnchor="end" height={70} interval={interval} tick={{ fontSize: 12 }} />
        <YAxis
          width={compact ? 40 : 60}
          tick={{ fontSize: 12 }}
          tickFormatter={tick}
          label={compact ? undefined : { value: yLabel, angle: -90, position: 'insideLeft', offset: 0, style: { textAnchor: 'middle' } }}
        />
        <Tooltip content={<SingleTooltip unit={unit} digits={digits} />} cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
        <Bar dataKey={dataKey} fill={COLOR} radius={[3, 3, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export default function BikeshareFleetCharts() {
  const [fleet, setFleet] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    loadFleet().then(d => {
      if (!live) return;
      if (d) setFleet(d); else setFailed(true);
    });
    return () => { live = false; };
  }, []);

  if (failed) return null;
  if (!fleet) {
    return <div className="text-center py-12 text-sm" style={{ color: 'var(--ink-3)' }}>Loading fleet data…</div>;
  }

  const rows = fleet.months.map((m, i) => ({
    month: m,
    label: monthLabel(m),
    bikes: fleet.bikes[i],
    stations: fleet.stations[i],
    perBike: fleet.bikes[i] ? fleet.trips[i] / daysInMonth(m) / fleet.bikes[i] : null,
  }));
  const withStations = rows.filter(r => r.stations != null);

  return (
    <>
      <section>
        <h3 className="dd-title text-lg mb-1" style={{ color: 'var(--ink)' }}>
          Bikes in service, by month
        </h3>
        <p className="text-sm mb-3" style={{ color: 'var(--ink-2)' }}>
          Distinct bikes that made at least one trip that month. Bike IDs are recorded from January 2019.
        </p>
        <MonthlyBars data={rows} dataKey="bikes" yLabel="Bikes" unit="bikes" />
      </section>

      <section>
        <h3 className="dd-title text-lg mb-1" style={{ color: 'var(--ink)' }}>
          Stations in service, by month
        </h3>
        <p className="text-sm mb-3" style={{ color: 'var(--ink-2)' }}>
          Stations where at least one trip started that month.
        </p>
        <MonthlyBars data={withStations} dataKey="stations" yLabel="Stations" unit="stations" />
      </section>

      <section>
        <h3 className="dd-title text-lg mb-1" style={{ color: 'var(--ink)' }}>
          Trips per bike per day, by month
        </h3>
        <p className="text-sm mb-3" style={{ color: 'var(--ink-2)' }}>
          The month&rsquo;s trips divided by its days and by the bikes in service that month.
        </p>
        <MonthlyBars data={rows} dataKey="perBike" yLabel="Trips per bike per day" unit="trips per bike per day" digits={1} />
      </section>
    </>
  );
}
