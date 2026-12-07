'use client';
import { useEffect, useState } from 'react';
import { useLeads } from '@/hooks/useLeads';
import type { Profile } from '@/lib/types';
import Workspace from './Workspace';
import TeamView from './TeamView';
import ActivityView from './ActivityView';
import MembersView from './MembersView';
import FilesView from './FilesView';
import { useToast } from './Toast';

type Tab = 'leads' | 'team' | 'activity' | 'members' | 'files';
const TABS: [Tab, string][] = [
  ['leads', 'Leads'],
  ['team', 'Team'],
  ['activity', 'Activity log'],
  ['members', 'Members'],
  ['files', 'Files'],
];

export default function AdminShell({ me, people }: { me: Profile; people: Profile[] }) {
  const isAdmin = me.role === 'admin';
  const isManager = me.role === 'manager';
  const toast = useToast();
  const visibleTabs = TABS.filter(([t]) => (t === 'members' ? isAdmin : true));
  const { leads, loading, error, reload } = useLeads({ useMemberScope: isManager });
  const [tab, setTab] = useState<Tab>('leads');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [attendedOnlyFilter, setAttendedOnlyFilter] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [monthlyTarget, setMonthlyTarget] = useState<string>('20');
  const [savingTarget, setSavingTarget] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    fetch('/api/executive-settings', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (typeof d?.monthlyMqlTarget === 'number') {
          setMonthlyTarget(String(d.monthlyMqlTarget));
        }
      })
      .catch(() => {});
  }, [isAdmin]);

  async function saveTarget() {
    if (!isAdmin) return;
    const val = Math.max(0, Math.round(Number(monthlyTarget) || 0));
    setSavingTarget(true);
    try {
      const res = await fetch('/api/executive-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthlyMqlTarget: val })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not update target');
      setMonthlyTarget(String(json.monthlyMqlTarget));
      toast.show(`Monthly MQL target updated to ${json.monthlyMqlTarget}`);
    } catch (err: any) {
      toast.show(err?.message || 'Failed to save monthly target');
    } finally {
      setSavingTarget(false);
    }
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <nav className="tabs" role="tablist">
          {visibleTabs.map(([k, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''}
              onClick={() => {
                setTab(k);
                if (k === 'leads') {
                  setOwnerFilter('all');
                  setAttendedOnlyFilter(false);
                  setStatusFilter('all');
                }
              }}>{n}</button>
          ))}
        </nav>

        {isAdmin && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 12,
              padding: '5px 10px',
              boxShadow: '0 2px 6px rgba(15, 23, 42, 0.04)'
            }}
            title="Admin only: Sets the Monthly MQL Target reflected on the Executive Dashboard"
          >
            <span style={{ fontSize: 12, fontWeight: 700, color: '#475569', whiteSpace: 'nowrap' }}>
              Monthly Target (MQL):
            </span>
            <input
              type="number"
              min={0}
              step={5}
              value={monthlyTarget}
              onChange={e => setMonthlyTarget(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  saveTarget();
                }
              }}
              aria-label="Monthly MQL Target"
              style={{
                width: 72,
                padding: '4px 8px',
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 700
              }}
            />
            <button
              type="button"
              className="btn primary"
              style={{ padding: '5px 11px', fontSize: 12, borderRadius: 8 }}
              disabled={savingTarget}
              onClick={saveTarget}
            >
              {savingTarget ? 'Saving…' : 'Set Target'}
            </button>
          </div>
        )}
      </div>
      {tab === 'leads' && (
        <Workspace
          key={`${ownerFilter}-${attendedOnlyFilter}-${statusFilter}`}
          leads={leads}
          loading={loading}
          error={error}
          reload={reload}
          me={me}
          people={people}
          isAdmin={isAdmin}
          isManager={isManager}
          initialOwner={ownerFilter}
          initialAttendedOnly={attendedOnlyFilter}
          initialStatus={statusFilter}
        />
      )}
      {tab === 'team' && (
        <TeamView
          leads={leads}
          people={people}
          onOpenMember={(id, opts) => {
            setOwnerFilter(id);
            setAttendedOnlyFilter(opts?.attendedOnly ?? true);
            setStatusFilter(opts?.status ?? 'all');
            setTab('leads');
          }}
        />
      )}
      {tab === 'activity' && <ActivityView people={people} useServerEndpoint={isManager} />}
      {tab === 'members' && isAdmin && <MembersView people={people} me={me} leads={leads} />}
      {tab === 'files' && <FilesView leads={leads} people={people} me={me} isAdmin={isAdmin} reload={reload} />}
      {toast.node}
    </>
  );
}
