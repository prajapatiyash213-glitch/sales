'use client';
import { useLeads } from '@/hooks/useLeads';
import type { Profile } from '@/lib/types';
import Workspace from './Workspace';

export default function SalesShell({ me, people = [me] }: { me: Profile; people?: Profile[] }) {
  const hasSharedAccess = Boolean(
    (me.allowed_member_ids && me.allowed_member_ids.length > 0) ||
    (me.allowed_companies && me.allowed_companies.length > 0)
  );
  const { leads, loading, error, reload } = useLeads({ useMemberScope: hasSharedAccess });
  return <Workspace leads={leads} loading={loading} error={error} reload={reload} me={me} people={people} isAdmin={false} />;
}
