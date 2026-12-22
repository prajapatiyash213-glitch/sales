'use client';

import { useState } from 'react';
import { WON_STAGES, type DealRow } from './executiveTypes';

export type KpiDrillKey = 'contacted' | 'demoScheduled' | 'demoDone' | 'mql';

const KPI_META: Record<KpiDrillKey, { title: string; subtitle: string }> = {
  contacted: {
    title: 'Contacted Breakdown',
    subtitle: 'Leads with status = Contacted'
  },
  demoScheduled: {
    title: 'Demo Scheduled Breakdown',
    subtitle: 'Leads with Demo Scheduled or further progressed'
  },
  demoDone: {
    title: 'Demo Done Breakdown',
    subtitle: 'Leads with Meeting/Demo done or Proposal+ stage'
  },
  mql: {
    title: 'Qualified (MQL) Breakdown',
    subtitle: 'Leads with status = Prospect (Meeting/Demo done)'
  }
};

interface Props {
  kpiKey: KpiDrillKey;
  deals: DealRow[];
  onClose: () => void;
}

export default function KpiBreakdownCard({ kpiKey, deals, onClose }: Props) {
  const [selectedMember, setSelectedMember] = useState<string>('');
  const meta = KPI_META[kpiKey];

  const memberCounts = Array.from(
    deals.reduce((map, d) => {
      map.set(d.member, (map.get(d.member) || 0) + 1);
      return map;
    }, new Map<string, number>())
  )
    .map(([member, count]) => ({ member, count }))
    .sort((a, b) => b.count - a.count || a.member.localeCompare(b.member));

  const maxMemberCount = memberCounts[0]?.count || 1;
  const visibleDeals = selectedMember ? deals.filter(d => d.member === selectedMember) : deals;

  return (
    <section
      className="exec-card"
      style={{
        marginBottom: 14,
        borderColor: '#FDBA74',
        boxShadow: '0 8px 24px rgba(255, 107, 0, 0.08)'
      }}
    >
      <div className="exec-hd" style={{ alignItems: 'center' }}>
        <div>
          <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span>{meta.title}</span>
            <span
              className="num"
              style={{
                fontSize: 12,
                fontWeight: 800,
                background: '#FFF7ED',
                color: '#C2410C',
                border: '1px solid #FED7AA',
                padding: '2px 9px',
                borderRadius: 999
              }}
            >
              {deals.length} {deals.length === 1 ? 'lead' : 'leads'}
            </span>
          </h2>
          <div className="exec-sub" style={{ marginTop: 2 }}>
            {meta.subtitle}
            {selectedMember ? ` · Filtered by ${selectedMember}` : ' · Click a member to filter list'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {selectedMember && (
            <button
              type="button"
              className="btn"
              style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
              onClick={() => setSelectedMember('')}
            >
              All members
            </button>
          )}
          <button
            type="button"
            className="btn"
            style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
            onClick={onClose}
          >
            ✕ Close
          </button>
        </div>
      </div>

      {deals.length === 0 ? (
        <div className="exec-sub">No leads found for this metric in the current filters.</div>
      ) : (
        <div className="exec-g2" style={{ marginBottom: 0 }}>
          {/* Member-wise summary: kisne kiya */}
          <div className="exec-scroll" style={{ maxHeight: 280, overflowY: 'auto' }}>
            <table className="exec-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th style={{ minWidth: 110 }}>Count</th>
                  <th className="r">Share</th>
                </tr>
              </thead>
              <tbody>
                {memberCounts.map(m => {
                  const isSel = selectedMember === m.member;
                  const share = deals.length > 0 ? Math.round((m.count / deals.length) * 100) : 0;
                  const barPct = Math.round((m.count / maxMemberCount) * 100);
                  return (
                    <tr
                      key={m.member}
                      style={{
                        cursor: 'pointer',
                        background: isSel ? '#FFF7ED' : undefined
                      }}
                      onClick={() => setSelectedMember(prev => (prev === m.member ? '' : m.member))}
                      title={`Click to filter ${m.member}'s leads`}
                    >
                      <td>
                        <strong style={{ color: isSel ? '#C2410C' : undefined }}>{m.member}</strong>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className="num" style={{ fontWeight: 800, minWidth: 24 }}>{m.count}</span>
                          <div className="exec-bar" style={{ flex: 1, marginTop: 0, height: 5 }}>
                            <i style={{ width: `${barPct}%`, background: '#FF6B00' }} />
                          </div>
                        </div>
                      </td>
                      <td className="r num exec-sub">{share}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Matching Leads List */}
          <div className="exec-scroll" style={{ maxHeight: 280, overflowY: 'auto' }}>
            <table className="exec-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Company</th>
                  <th>Member</th>
                  <th>Medium</th>
                  <th>Stage</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleDeals.map(d => (
                  <tr key={d.id}>
                    <td><strong>{d.name}</strong></td>
                    <td>{d.company}</td>
                    <td>{d.member}</td>
                    <td>{d.medium}</td>
                    <td>
                      <span className={`exec-pill ${WON_STAGES.has(d.stage) ? 'won' : d.stage === 'Closed Lost' ? 'lost' : ''}`}>
                        {d.stage}
                      </span>
                    </td>
                    <td>{d.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
