import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { enrichLeadRecord } from '@/lib/metaHelper';
import { readExecutiveSettings } from '@/lib/executiveSettings';
import type { Lead, Profile, Role } from '@/lib/types';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 1000;

export async function GET() {
  try {
    const supabase = createClient();
    const {
      data: { user }
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: myProfile } = await supabase
      .from('profiles')
      .select('id, role, active')
      .eq('id', user.id)
      .single();

    const isSuperAdmin =
      Boolean(myProfile?.active) &&
      myProfile?.role !== 'admin' &&
      user.user_metadata?.app_role === 'super_admin';

    if (!isSuperAdmin) {
      return NextResponse.json(
        { error: 'Forbidden: Executive dashboard is restricted to Super Admin accounts.' },
        { status: 403 }
      );
    }

    const admin = createAdminClient();
    const [{ data: profilesData, error: profError }, usersResult, execSettings] = await Promise.all([
      admin.from('profiles').select('id, email, full_name, role, active, created_at').order('full_name'),
      admin.auth.admin.listUsers({ perPage: 200 }).catch(() => ({ data: { users: [] } })),
      readExecutiveSettings(admin)
    ]);

    if (profError) {
      return NextResponse.json({ error: profError.message }, { status: 500 });
    }

    const metaMap = new Map((usersResult?.data?.users || []).map(u => [u.id, u.user_metadata || {}]));
    const profiles: Profile[] = ((profilesData as Profile[]) || []).map(p => {
      const meta = metaMap.get(p.id) || {};
      const effectiveRole: Role =
        p.role === 'admin'
          ? 'admin'
          : meta.app_role === 'super_admin'
          ? 'super_admin'
          : meta.app_role === 'manager'
          ? 'manager'
          : 'member';
      return { ...p, role: effectiveRole };
    });

    const allLeads: Lead[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await admin
        .from('leads')
        .select('*')
        .order('lead_date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const rows = data || [];
      for (const row of rows) {
        allLeads.push(enrichLeadRecord(row) as Lead);
      }
      if (rows.length < PAGE_SIZE) break;
    }

    return NextResponse.json({
      profiles,
      leads: allLeads,
      monthlyMqlTarget: execSettings.monthlyMqlTarget,
      generatedAt: new Date().toISOString()
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load executive dashboard' },
      { status: 500 }
    );
  }
}
