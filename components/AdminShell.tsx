'use client';
import { useState } from 'react';
import { useLeads } from '@/hooks/useLeads';
import type { Profile } from '@/lib/types';
import Workspace from './Workspace';
import TeamView from './TeamView';
import ActivityView from './ActivityView';
import MembersView from './MembersView';
import FilesView from './FilesView';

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
  const visibleTabs = TABS.filter(([t]) => (t === 'members' ? isAdmin : true));
  const { leads, loading, error, reload } = useLeads({ useMemberScope: isManager });
  const [tab, setTab] = useState<Tab>('leads');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [attendedOnlyFilter, setAttendedOnlyFilter] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');

  return (
    <>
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
    </>
  );
}
