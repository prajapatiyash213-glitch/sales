import { redirect } from 'next/navigation';
import { requireProfile } from '@/lib/auth';
import AppHeader from '@/components/AppHeader';
import ExecutiveDashboard from '@/components/ExecutiveDashboard';
import './executive.css';

export const dynamic = 'force-dynamic';

export default async function ExecutivePage() {
  const me = await requireProfile();

  if (me.role === 'admin' || me.role === 'manager') {
    redirect('/admin');
  }
  if (me.role !== 'super_admin') {
    redirect('/sales');
  }

  return (
    <>
      <AppHeader profile={me} />
      <main className="wrap">
        <ExecutiveDashboard me={me} />
      </main>
    </>
  );
}
