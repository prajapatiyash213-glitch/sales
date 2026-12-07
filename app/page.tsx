import { redirect } from 'next/navigation';
import { requireProfile } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const profile = await requireProfile();
  if (profile.role === 'super_admin') redirect('/executive');
  redirect(profile.role === 'admin' || profile.role === 'manager' ? '/admin' : '/sales');
}
