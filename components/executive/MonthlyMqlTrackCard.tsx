'use client';

import type { MonthlyTrackRow, PeriodKey } from './executiveTypes';

interface Props {
  monthlyTarget: number;
  monthFilter: string;
  period: PeriodKey;
  rows: MonthlyTrackRow[];
  onClearMonthFilter: () => void;
  onToggleMonth: (monthKey: string) => void;
}

export default function MonthlyMqlTrackCard({
  monthlyTarget,
  monthFilter,
  period,
  rows,
  onClearMonthFilter,
  onToggleMonth
}: Props) {
  return (
    <section className="exec-card" style={{ marginBottom: 14 }}>
      <div className="exec-hd">
        <div>
          <h2>Monthly MQL Target Track</h2>
          <span className="exec-sub">
            Progress based on Qualified (MQL) vs monthly target ({monthlyTarget} MQL/month) · click any month to filter
          </span>
        </div>
        {monthFilter && (
          <button type="button" className="btn" style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }} onClick={onClearMonthFilter}>
            Show Period View
          </button>
        )}
      </div>
      <div className="exec-scroll">
        <table className="exec-table">
          <thead>
            <tr>
              <th>Month</th>
              <th className="r">Total Leads</th>
              <th className="r">Leads Connected</th>
              <th className="r">Qualified (MQL)</th>
              <th className="r">Monthly Target</th>
              <th style={{ minWidth: 160 }}>MQL Progress</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(m => {
              const isSelected = monthFilter === m.monthKey || (!monthFilter && period === 'month' && m.isCurrent);
              const barWidth = Math.min(100, m.pct);
              return (
                <tr
                  key={m.monthKey}
                  style={{ cursor: 'pointer', background: isSelected ? '#FFF7ED' : undefined }}
                  onClick={() => onToggleMonth(m.monthKey)}
                >
                  <td>
                    <strong>{m.label}</strong>
                    {m.isCurrent && (
                      <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 700, background: '#EFF6FF', color: '#1D4ED8', padding: '1px 7px', borderRadius: 999 }}>
                        Current
                      </span>
                    )}
                  </td>
                  <td className="r num">{m.total}</td>
                  <td className="r num">{m.engaged}</td>
                  <td className="r num"><strong>{m.mql}</strong></td>
                  <td className="r num">{m.target}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="exec-bar" style={{ flex: 1, marginTop: 0 }}>
                        <i style={{ width: `${barWidth}%`, background: m.done ? '#10B981' : '#FF6B00' }} />
                      </div>
                      <span className="num" style={{ fontSize: 12, fontWeight: 700, minWidth: 36, textAlign: 'right' }}>
                        {m.pct}%
                      </span>
                    </div>
                  </td>
                  <td>
                    {m.done ? (
                      <span className="exec-pill won">Done ✓</span>
                    ) : (
                      <span className="exec-pill">
                        {Math.max(0, m.target - m.mql)} MQL left
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
