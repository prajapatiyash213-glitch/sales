'use client';

import type { MediumBreakdownItem } from './executiveTypes';

interface Props {
  items: MediumBreakdownItem[];
  totalLeads: number;
  mediumFilter: string;
  onToggleMedium: (medium: string) => void;
}

export default function MediumBreakdownCard({
  items,
  totalLeads,
  mediumFilter,
  onToggleMedium
}: Props) {
  return (
    <section className="exec-card" style={{ marginBottom: 14 }}>
      <div className="exec-hd">
        <div>
          <h2>Outreach medium</h2>
          <span className="exec-sub">
            Phone, Email, LinkedIn & WhatsApp across first connect and follow-ups · click to filter
          </span>
        </div>
        {mediumFilter && (
          <button
            type="button"
            className="btn"
            style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
            onClick={() => onToggleMedium(mediumFilter)}
          >
            Clear medium ({mediumFilter})
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="exec-sub">No outreach mediums recorded in this view.</div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: 10
          }}
        >
          {items.map(item => {
            const isSelected = mediumFilter === item.medium;
            const sharePct = totalLeads > 0 ? Math.round((item.value / totalLeads) * 100) : 0;
            return (
              <button
                key={item.medium}
                type="button"
                onClick={() => onToggleMedium(item.medium)}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: isSelected ? `2px solid ${item.color}` : '1px solid #E2E8F0',
                  background: isSelected ? '#FFF7ED' : '#F8FAFC',
                  cursor: 'pointer',
                  transition: 'border-color 0.15s ease, background 0.15s ease'
                }}
                title={`Click to filter by ${item.medium}`}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 700, color: '#0F172A' }}>
                    <i style={{ width: 9, height: 9, borderRadius: 3, background: item.color, display: 'inline-block' }} />
                    {item.medium}
                  </span>
                  <span className="num" style={{ fontSize: 11.5, fontWeight: 700, color: '#64748B' }}>
                    {sharePct}%
                  </span>
                </div>
                <div className="num" style={{ fontSize: 22, fontWeight: 800, color: '#0F172A', margin: '4px 0 2px' }}>
                  {item.value}
                </div>
                <div style={{ fontSize: 12, color: '#64748B' }}>
                  {item.connected} connected · {item.mql} MQL{item.won > 0 ? ` · ${item.won} won` : ''}
                </div>
                <div className="exec-bar" style={{ marginTop: 8, height: 5 }}>
                  <i style={{ width: `${Math.min(100, sharePct)}%`, background: item.color }} />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
