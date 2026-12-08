'use client';

import { fmtDate } from '@/lib/format';
import { DAY_MS, STAGE_HEX, type DealRow } from './executiveTypes';

interface Props {
  overdueCount: number;
  dueNext7: number;
  dueList: DealRow[];
  todayDate: Date;
}

export default function FollowUpsCard({ overdueCount, dueNext7, dueList, todayDate }: Props) {
  return (
    <div className="exec-card">
      <div className="exec-hd">
        <h2>Follow-ups</h2>
        <span className="exec-sub">
          {overdueCount} overdue · {dueNext7} due in 7 days
        </span>
      </div>
      <div className="exec-scroll">
        <table className="exec-table">
          <thead>
            <tr>
              <th>Due</th>
              <th>Company</th>
              <th>Member</th>
              <th>Stage</th>
            </tr>
          </thead>
          <tbody>
            {dueList.length === 0 ? (
              <tr>
                <td colSpan={4} className="exec-sub">No follow-ups due in this view.</td>
              </tr>
            ) : (
              dueList.map(d => {
                const diffDays = d.next ? Math.round((todayDate.getTime() - d.next.getTime()) / DAY_MS) : 0;
                const late = Boolean(d.overdue && d.next && d.next <= todayDate);
                return (
                  <tr key={d.id}>
                    <td className={`num ${late ? 'exec-late' : ''}`}>
                      {late
                        ? (diffDays > 0 ? `${diffDays}d late` : 'Due today')
                        : d.nextYmd
                        ? fmtDate(d.nextYmd)
                        : 'Overdue'}
                    </td>
                    <td><strong>{d.company}</strong></td>
                    <td>{d.member}</td>
                    <td>
                      <span
                        className="exec-pill"
                        style={{
                          background: `${STAGE_HEX[d.stage] || '#64748B'}1F`,
                          color: STAGE_HEX[d.stage] || '#334155'
                        }}
                      >
                        {d.stage}
                      </span>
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
