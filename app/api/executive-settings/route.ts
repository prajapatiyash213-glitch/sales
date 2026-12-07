import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { readExecutiveSettings, writeExecutiveSettings } from '@/lib/executiveSettings';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const admin = createAdminClient();
    const settings = await readExecutiveSettings(admin);
    return NextResponse.json(settings);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to read target settings' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, role, active, full_name, email')
      .eq('id', user.id)
      .single();

    if (!profile || !profile.active || profile.role !== 'admin') {
      return NextResponse.json(
        { error: 'Forbidden: Only Admins can update the Monthly MQL Target.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const num = Number(body?.monthlyMqlTarget);
    if (!Number.isFinite(num) || num < 0) {
      return NextResponse.json({ error: 'Enter a valid non-negative number for Monthly MQL Target.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const saved = await writeExecutiveSettings(admin, {
      monthlyMqlTarget: num,
      updatedBy: profile.full_name || profile.email || user.email || 'Admin'
    });

    return NextResponse.json({ success: true, ...saved });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save target settings' }, { status: 500 });
  }
}
