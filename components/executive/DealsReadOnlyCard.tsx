'use client';

import { WON_STAGES, type DealRow, type SortKey } from './executiveTypes';

interface Props {
  deals: DealRow[];
  searchQuery: string;
  onSearchChange: (val: string) => void;
  sortKey: SortKey;
  sortDir: 1 | -1;
  onSort: (key: SortKey) => void;
}

const COLUMNS: [SortKey, string][] = [
  ['name', 'Name'],
  ['company', 'Company'],
  ['designation', 'Designation'],
  ['member', 'Member'],
  ['medium', 'Medium'],
  ['stage', 'Stage'],
  ['status', 'Status']
];

export default function DealsReadOnlyCard({
  deals,
  searchQuery,
  onSearchChange,
  sortKey,
  sortDir,
  onSort
}: Props) {
  return (
    <section className="exec-card" style={{ marginBottom: 32 }}>
      <div className="exec-hd">
        <div>
          <h2>Leads (Read-Only)</h2>
          <span className="exec-sub">
            {deals.length > 50
              ? `Showing 50 of ${deals.length} leads — narrow with filters or search`
              : `${deals.length} leads`}
          </span>
        </div>
        <input
          className="exec-search"
          type="search"
          value={searchQuery}
          onChange={e => onSearchChange(e.target.value)}
          placeholder="Search name, company, designation, member, medium…"
        />
      </div>
      <div className="exec-scroll">
        <table className="exec-table">
          <thead>
            <tr>
              {COLUMNS.map(([k, label]) => (
                <th key={k} className="sortable" onClick={() => onSort(k)}>
                  {label}
                  {sortKey === k ? (sortDir > 0 ? ' ↑' : ' ↓') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {deals.length === 0 ? (
              <tr>
                <td colSpan={7} className="exec-sub">No matching leads found.</td>
              </tr>
            ) : (
              deals.slice(0, 50).map(d => (
                <tr key={d.id}>
                  <td><strong>{d.name}</strong></td>
                  <td><strong>{d.company}</strong></td>
                  <td>{d.designation}</td>
                  <td>{d.member}</td>
                  <td>{d.medium}</td>
                  <td>
                    <span className={`exec-pill ${WON_STAGES.has(d.stage) ? 'won' : d.stage === 'Closed Lost' ? 'lost' : ''}`}>
                      {d.stage}
                    </span>
                  </td>
                  <td>{d.status}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
