import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { decodeLeadComments, enrichLeadRecord, normalizePhoneForDedupe } from '@/lib/metaHelper';

function getAdminClient() {
  return createAdminClient();
}

async function getAuthenticatedScope() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, active, full_name, email')
    .eq('id', user.id)
    .single();
  if (!profile || !profile.active) return null;

  const allowedMemberIds = Array.isArray(user.user_metadata?.allowed_member_ids)
    ? (user.user_metadata.allowed_member_ids as string[])
    : [];
  const allowedCompanies = Array.isArray(user.user_metadata?.allowed_companies)
    ? (user.user_metadata.allowed_companies as string[]).map(c => String(c).trim().toLowerCase()).filter(Boolean)
    : [];

  const isAdmin = profile.role === 'admin';
  if (!isAdmin && user.user_metadata?.app_role === 'super_admin') return null;
  const isManager = !isAdmin && (profile.role === 'manager' || user.user_metadata?.app_role === 'manager');

  return {
    userId: user.id,
    isAdmin,
    isManager,
    allowedMemberSet: new Set([user.id, ...allowedMemberIds]),
    allowedCompanySet: new Set(allowedCompanies),
  };
}

function canAccessLead(
  lead: { owner_id?: string | null; company?: string | null },
  scope: NonNullable<Awaited<ReturnType<typeof getAuthenticatedScope>>>
) {
  if (scope.isAdmin || scope.isManager) return true;
  if (lead.owner_id && scope.allowedMemberSet.has(lead.owner_id)) return true;
  const comp = (lead.company || '').trim().toLowerCase();
  if (comp && scope.allowedCompanySet.has(comp)) return true;
  return false;
}

export async function GET(req: Request) {
  try {
    const scope = await getAuthenticatedScope();
    if (!scope) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getAdminClient();
    const { searchParams } = new URL(req.url);
    const resource = searchParams.get('resource');

    if (resource === 'check_duplicate') {
      const mobile = searchParams.get('mobile') || '';
      const excludeId = searchParams.get('excludeId') || '';
      const normMob = normalizePhoneForDedupe(mobile);
      if (!normMob) {
        return NextResponse.json({ mobileMatch: null });
      }

      const PAGE = 1000;
      let hit: any = null;
      for (let from = 0; ; from += PAGE) {
        let q = admin
          .from('leads')
          .select('id, brand, owner_id, lead_stage, comments')
          .range(from, from + PAGE - 1);
        if (excludeId) q = q.neq('id', excludeId);
        const { data, error } = await q;
        if (error) throw error;
        const rows = data || [];
        hit = rows.find((al: any) => {
          const decoded = decodeLeadComments(al.comments);
          const existingMob = decoded.meta.mobile_phone || (!decoded.meta.corporate_phone ? decoded.meta.contact_no : '');
          return normalizePhoneForDedupe(existingMob) === normMob;
        });
        if (hit || rows.length < PAGE) break;
      }

      if (!hit) {
        return NextResponse.json({ mobileMatch: null });
      }
      const { data: ownerProf } = await admin
        .from('profiles')
        .select('full_name, email')
        .eq('id', hit.owner_id)
        .maybeSingle();

      return NextResponse.json({
        mobileMatch: {
          id: hit.id,
          brand: hit.brand,
          lead_stage: hit.lead_stage,
          owner_name: ownerProf?.full_name || ownerProf?.email || 'another member'
        }
      });
    }

    if (resource === 'activity') {
      if (!scope.isAdmin && !scope.isManager) {
        return NextResponse.json({ error: 'Manager or Admin access required' }, { status: 403 });
      }
      const actor = searchParams.get('actor');
      const since = searchParams.get('since');
      const hasSince = Boolean(since && !Number.isNaN(Date.parse(since)));

      const allItems: any[] = [];
      const PAGE = 1000;
      const MAX_ROWS = hasSince ? 5000 : 200;

      for (let from = 0; from < MAX_ROWS; from += PAGE) {
        const to = Math.min(from + PAGE - 1, MAX_ROWS - 1);
        let query = admin
          .from('lead_activity')
          .select('*')
          .order('created_at', { ascending: false })
          .range(from, to);
        if (actor && actor !== 'all') query = query.eq('actor_id', actor);
        if (hasSince && since) query = query.gte('created_at', since);

        const { data, error } = await query;
        if (error) throw error;
        const rows = data || [];
        allItems.push(...rows);
        if (rows.length < PAGE || allItems.length >= MAX_ROWS) break;
      }

      return NextResponse.json({ items: allItems });
    }
    const all: any[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await admin
        .from('leads')
        .select('*')
        .order('lead_date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      all.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }

    const accessible = all
      .map(l => enrichLeadRecord(l))
      .filter(l => canAccessLead(l, scope));

    return NextResponse.json({ leads: accessible });
  } catch (err: any) {
    console.error('[API /api/member-leads GET Error]:', err);
    return NextResponse.json({ error: err?.message || 'Server error' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const scope = await getAuthenticatedScope();
    if (!scope) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id, patch } = await req.json();
    if (!id || !patch || typeof patch !== 'object') {
      return NextResponse.json({ error: 'Missing id or patch' }, { status: 400 });
    }

    const admin = getAdminClient();
    const { data: curLead, error: fetchErr } = await admin
      .from('leads')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchErr || !curLead) {
      return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    }

    if (!canAccessLead(curLead, scope)) {
      return NextResponse.json({ error: 'Forbidden: no access to this lead' }, { status: 403 });
    }

    // Only Admins & Managers can reassign ownership
    const safePatch: any = { ...patch };
    if (!scope.isAdmin && !scope.isManager) {
      delete safePatch.owner_id;
    }

    let { data: updated, error } = await admin
      .from('leads')
      .update(safePatch)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error && (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('company'))) {
      const fallback = { ...safePatch };
      delete fallback.first_name;
      delete fallback.last_name;
      delete fallback.designation;
      delete fallback.mobile_phone;
      delete fallback.corporate_phone;
      delete fallback.contact_no;
      if (error.message?.includes('company')) delete fallback.company;
      const retry = await admin.from('leads').update(fallback).eq('id', id).select().maybeSingle();
      error = retry.error;
      updated = retry.data;
    }

    if (error) throw error;
    return NextResponse.json({ success: true, lead: updated });
  } catch (err: any) {
    console.error('[API /api/member-leads PATCH Error]:', err);
    return NextResponse.json({ error: err?.message || 'Server error' }, { status: 500 });
  }
}

function stripFallbackColumns(row: Record<string, any>, errMessage?: string) {
  const copy = { ...row };
  delete copy.first_name;
  delete copy.last_name;
  delete copy.designation;
  delete copy.mobile_phone;
  delete copy.corporate_phone;
  delete copy.contact_no;
  if (errMessage?.includes('company')) delete copy.company;
  return copy;
}

export async function POST(req: Request) {
  try {
    const scope = await getAuthenticatedScope();
    if (!scope) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!scope.isAdmin && !scope.isManager) {
      return NextResponse.json({ error: 'Manager or Admin access required' }, { status: 403 });
    }

    const body = await req.json();
    const admin = getAdminClient();

    if (body.action === 'bulk_transfer') {
      const ids: string[] = Array.isArray(body.ids) ? body.ids : [];
      const ownerId: string = body.owner_id;
      if (!ids.length || !ownerId) {
        return NextResponse.json({ error: 'ids and owner_id are required' }, { status: 400 });
      }
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const { error } = await admin.from('leads').update({ owner_id: ownerId }).in('id', chunk);
        if (error) throw error;
      }
      return NextResponse.json({ success: true, count: ids.length });
    }

    if (body.action === 'create_lead') {
      const payload = body.payload || {};
      let { data, error } = await admin.from('leads').insert(payload).select().maybeSingle();
      if (error && (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('company'))) {
        const fallback = stripFallbackColumns(payload, error.message);
        const retry = await admin.from('leads').insert(fallback).select().maybeSingle();
        error = retry.error;
        data = retry.data;
      }
      if (error) throw error;
      return NextResponse.json({ success: true, lead: data });
    }

    if (body.action === 'import_leads') {
      const rows: any[] = Array.isArray(body.rows) ? body.rows : [];
      if (!rows.length) {
        return NextResponse.json({ success: true, leads: [] });
      }
      let { data, error } = await admin.from('leads').insert(rows).select();
      if (error && (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('company'))) {
        const fallbackRows = rows.map(r => stripFallbackColumns(r, error?.message));
        const retry = await admin.from('leads').insert(fallbackRows).select();
        error = retry.error;
        data = retry.data;
      }
      if (error) throw error;
      return NextResponse.json({ success: true, leads: data || [] });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/member-leads POST Error]:', err);
    return NextResponse.json({ error: err?.message || 'Server error' }, { status: 500 });
  }
}
