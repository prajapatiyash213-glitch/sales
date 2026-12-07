import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import AppHeader from '@/components/AppHeader';
import AdminShell from '@/components/AdminShell';
import type { Profile } from '@/lib/types';

export const dynamic = 'force-dynamic';

const DEMO_PEOPLE: Profile[] = [
  { id: 'demo-admin-id', email: 'yash.tecnoprism@gmail.com', full_name: 'Yash Prajapati', role: 'admin', active: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 'demo-sales-id', email: 'pinali.timba@tecnoprism.com', full_name: 'Pinali Timba', role: 'member', active: true, created_at: '2026-01-01T00:00:00Z' }
];

export default async function AdminPage() {
  const me = await requireProfile();
  if (me.role === 'super_admin') redirect('/executive');
  if (me.role !== 'admin' && me.role !== 'manager') redirect('/sales');

  const admin = createAdminClient();
  const [{ data: profilesData }, usersResult] = await Promise.all([
    admin.from('profiles').select('*').order('full_name'),
    admin.auth.admin.listUsers({ perPage: 100 }).catch(() => ({ data: { users: [] } }))
  ]);

  const metaMap = new Map((usersResult?.data?.users || []).map(u => [u.id, u.user_metadata || {}]));
  const people: Profile[] = ((profilesData as Profile[]) ?? [me]).map(p => {
    const meta = metaMap.get(p.id) || {};
    const effectiveRole =
      p.role === 'admin'
        ? 'admin'
        : meta.app_role === 'super_admin'
        ? 'super_admin'
        : meta.app_role === 'manager'
        ? 'manager'
        : 'member';
    return {
      ...p,
      role: effectiveRole,
      allowed_member_ids: (meta.allowed_member_ids as string[]) || [],
      allowed_companies: (meta.allowed_companies as string[]) || []
    };
  });

  return (
    <>
      <AppHeader profile={me} />
      <main className="wrap"><AdminShell me={me} people={people} /></main>
    </>
  );
}
