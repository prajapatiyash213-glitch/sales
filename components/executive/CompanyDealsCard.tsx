'use client';

import type { CompanyDealItem } from './executiveTypes';

interface Props {
  items: CompanyDealItem[];
  totalCount: number;
  maxVal: number;
  loading: boolean;
  companySearch: string;
  onSearchChange: (val: string) => void;
  companyFilter: string;
  onToggleCompany: (company: string) => void;
}

export default function CompanyDealsCard({
  items,
  totalCount,
  maxVal,
  loading,
  companySearch,
  onSearchChange,
  companyFilter,
  onToggleCompany
}: Props) {
  return (
    <div className="exec-card">
      <div className="exec-hd" style={{ alignItems: 'center' }}>
        <div>
          <h2>Company-wise leads</h2>
          <span className="exec-sub">
            {items.length} of {totalCount} companies · click to filter
          </span>
        </div>
        <input
          type="search"
          className="exec-search"
          style={{ minHeight: 32, width: 175, fontSize: 12.5, padding: '0 10px' }}
          placeholder="Search company…"
          value={companySearch}
          onChange={e => onSearchChange(e.target.value)}
        />
      </div>
      <div className="exec-scroll" style={{ maxHeight: 305, overflowY: 'auto' }}>
        <table className="exec-table">
          <thead>
            <tr>
              <th style={{ width: 30 }}>#</th>
              <th>Company</th>
              <th style={{ minWidth: 110 }}>Leads</th>
              <th className="r">Connected</th>
              <th className="r">MQL</th>
              <th className="r">Won</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="exec-sub">
                  {loading ? 'Loading companies…' : 'No company leads match this filter.'}
                </td>
              </tr>
            ) : (
              items.map((d, idx) => {
                const isSelected = companyFilter === d.company;
                const pct = Math.round((d.value / maxVal) * 100);
                return (
                  <tr
                    key={d.company}
                    style={{
                      cursor: 'pointer',
                      background: isSelected ? '#FFF7ED' : undefined
                    }}
                    onClick={() => onToggleCompany(d.company)}
                    title={`Click to filter by ${d.company}`}
                  >
                    <td className="num exec-sub">{idx + 1}</td>
                    <td>
                      <strong style={{ color: isSelected ? '#C2410C' : undefined }}>
                        {d.company}
                      </strong>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="num" style={{ fontWeight: 700, minWidth: 26 }}>
                          {d.value}
                        </span>
                        <div className="exec-bar" style={{ flex: 1, marginTop: 0, height: 5 }}>
                          <i style={{ width: `${pct}%`, background: '#FF6B00' }} />
                        </div>
                      </div>
                    </td>
                    <td className="r num">{d.connected}</td>
                    <td className="r num">{d.mql}</td>
                    <td className="r num" style={{ color: d.won > 0 ? '#059669' : undefined, fontWeight: d.won > 0 ? 700 : undefined }}>
                      {d.won}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
