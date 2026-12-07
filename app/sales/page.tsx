import { redirect } from 'next/navigation';
import { requireProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import AppHeader from '@/components/AppHeader';
import SalesShell from '@/components/SalesShell';
import type { Profile } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function SalesPage() {
  const me = await requireProfile();
  if (me.role === 'super_admin') redirect('/executive');
  if (me.role === 'admin' || me.role === 'manager') redirect('/admin');

  let people: Profile[] = [me];
  try {
    const admin = createAdminClient();
    const { data } = await admin.from('profiles').select('id, email, full_name, role, active').order('full_name');
    if (data && data.length > 0) people = data as Profile[];
  } catch {
    const { data } = await createClient().from('profiles').select('id, email, full_name, role, active');
    if (data && data.length > 0) people = data as Profile[];
  }

  return (
    <>
      <AppHeader profile={me} />
      <main className="wrap"><SalesShell me={me} people={people} /></main>
    </>
  );
}
