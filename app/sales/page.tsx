import { redirect } from 'next/navigation';
import { requireProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import AppHeader from '@/components/AppHeader';
import SalesShell from '@/components/SalesShell';
import type { Profile } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function SalesPage() {
  const me = await requireProfile();
  if (me.role === 'admin') redirect('/admin');

  const { data } = await createClient().from('profiles').select('id, email, full_name, role, active');
  const people = (data as Profile[]) ?? [me];

  return (
    <>
      <AppHeader profile={me} />
      <main className="wrap"><SalesShell me={me} people={people} /></main>
    </>
  );
}
