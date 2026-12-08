import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  cleanValue,
  encodeLeadComments,
  decodeLeadComments,
  enrichLeadRecord,
  parseFlexibleDate,
  MOBILE_PHONE_ALIASES,
  CORPORATE_PHONE_ALIASES,
  CONTACT_NO_ALIASES,
  FIRST_NAME_ALIASES,
  LAST_NAME_ALIASES,
  DESIGNATION_ALIASES,
  COMPANY_ALIASES,
  extractFromRow,
  EMAIL_REGEX,
  sanitizeAndExtractEmail,
  isValidContactNo
} from '@/lib/metaHelper';

const PAGE_SIZE = 1000;

async function getSessionActor() {
  const supabase = createClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, active')
    .eq('id', user.id)
    .single();
  if (!profile || !profile.active) return null;

  const isAdmin = profile.role === 'admin';
  const isSuperAdmin = !isAdmin && user.user_metadata?.app_role === 'super_admin';
  const isManager = !isAdmin && !isSuperAdmin && (profile.role === 'manager' || user.user_metadata?.app_role === 'manager');

  return { userId: user.id, isAdmin, isManager, isSuperAdmin };
}

export async function GET() {
  try {
    const actor = await getSessionActor();
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.isAdmin && !actor.isManager) {
      return NextResponse.json({ error: 'Forbidden: Admin or Manager access required' }, { status: 403 });
    }

    const supabase = createAdminClient();
    const profRes = await supabase.from('profiles').select('id, email, full_name, role, active');
    if (profRes.error) throw profRes.error;

    const allRows: any[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const leadsRes = await supabase
        .from('leads')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (leadsRes.error) throw leadsRes.error;
      const chunk = leadsRes.data || [];
      allRows.push(...chunk);
      if (chunk.length < PAGE_SIZE) break;
    }

    const enrichedLeads = allRows.map((l: any) => enrichLeadRecord(l));
    return NextResponse.json({ profiles: profRes.data || [], leads: enrichedLeads });
  } catch (err: any) {
    console.error('[API /api/sales-leads GET Error]:', err);
    return NextResponse.json({ error: err?.message || 'Server error' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const actor = await getSessionActor();
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.isAdmin && !actor.isManager) {
      return NextResponse.json({ error: 'Forbidden: Admin or Manager access required' }, { status: 403 });
    }

    const body = await req.json();
    const supabase = createAdminClient();

    const cleanEmail = sanitizeAndExtractEmail(body.email);
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      return NextResponse.json(
        { error: 'Valid email address is required (violates email_format: name@domain.com)' },
        { status: 400 }
      );
    }

    const firstName = extractFromRow(body, FIRST_NAME_ALIASES) || cleanValue(body.first_name || body.firstName || '');
    const lastName = extractFromRow(body, LAST_NAME_ALIASES) || cleanValue(body.last_name || body.lastName || '');
    const designation = extractFromRow(body, DESIGNATION_ALIASES) || cleanValue(body.designation || body.title || '');
    const rawMobilePhone = cleanValue(body.mobile_phone || body.mobilePhone || '') || extractFromRow(body, MOBILE_PHONE_ALIASES, {
      excludeKeySubstrings: ['corporate', 'corp', 'company', 'office', 'work', 'email', 'mail'],
      validator: isValidContactNo
    });
    const rawCorporatePhone = cleanValue(body.corporate_phone || body.corporatePhone || '') || extractFromRow(body, CORPORATE_PHONE_ALIASES, {
      excludeKeySubstrings: ['mobile', 'cell', 'personal', 'email', 'mail'],
      validator: isValidContactNo
    });
    const rawContactNo = cleanValue(body.contact_no || body.contactNo || '') || extractFromRow(body, CONTACT_NO_ALIASES, {
      excludeKeySubstrings: ['email', 'mail'],
      validator: isValidContactNo
    });
    const mobilePhone = isValidContactNo(rawMobilePhone) ? rawMobilePhone : '';
    const corporatePhone = isValidContactNo(rawCorporatePhone) ? rawCorporatePhone : '';
    const contactNo = mobilePhone || corporatePhone || (isValidContactNo(rawContactNo) ? rawContactNo : '');
    const company = extractFromRow(body, COMPANY_ALIASES) || cleanValue(body.company || body.company_name || '');
    const userComments = cleanValue(body.comments);

    const storedComments = encodeLeadComments(userComments, {
      first_name: firstName,
      last_name: lastName,
      designation,
      mobile_phone: mobilePhone,
      corporate_phone: corporatePhone,
      contact_no: contactNo
    });

    const payload: any = {
      first_name: firstName,
      last_name: lastName,
      designation,
      mobile_phone: mobilePhone,
      corporate_phone: corporatePhone,
      contact_no: contactNo,
      email: cleanEmail,
      company: company,
      brand: body.brand || 'Tecnoprism',
      owner_id: body.owner_id || actor.userId,
      lead_date: parseFlexibleDate(body.lead_date) || new Date().toISOString().split('T')[0],
      lead_source: body.lead_source || 'Inbound - Referral',
      lead_stage: body.lead_stage || 'Discovery',
      connect_date: parseFlexibleDate(body.connect_date || body.date_of_connect),
      comments: storedComments,
      followup2_date: parseFlexibleDate(body.followup2_date),
      followup2_comments: body.followup2_comments || null,
      lead_status: body.lead_status || 'New',
    };

    if (cleanEmail) {
      const { data: existingLeads } = await supabase
        .from('leads')
        .select('*')
        .eq('email', cleanEmail)
        .limit(1);

      if (existingLeads && existingLeads.length > 0) {
        const rawExisting = existingLeads[0];
        const existing = enrichLeadRecord(rawExisting);
        const patch: any = {};

        if (firstName && firstName !== existing.first_name) patch.first_name = firstName;
        if (lastName && lastName !== existing.last_name) patch.last_name = lastName;
        if (designation && designation !== existing.designation) patch.designation = designation;
        if (mobilePhone && mobilePhone !== existing.mobile_phone) patch.mobile_phone = mobilePhone;
        if (corporatePhone && corporatePhone !== existing.corporate_phone) patch.corporate_phone = corporatePhone;
        if (contactNo && contactNo !== existing.contact_no) patch.contact_no = contactNo;
        if (company && company !== existing.company) patch.company = company;
        if (payload.brand && payload.brand !== existing.brand) patch.brand = payload.brand;
        if (payload.lead_source && payload.lead_source !== existing.lead_source) patch.lead_source = payload.lead_source;
        if (payload.lead_stage && payload.lead_stage !== existing.lead_stage) patch.lead_stage = payload.lead_stage;
        if (payload.lead_status && payload.lead_status !== existing.lead_status) patch.lead_status = payload.lead_status;

        if (payload.connect_date !== undefined && payload.connect_date !== existing.connect_date) {
          patch.connect_date = payload.connect_date;
        }
        if (payload.followup2_date !== undefined && payload.followup2_date !== existing.followup2_date) {
          patch.followup2_date = payload.followup2_date;
        }
        if (payload.followup2_comments !== undefined && payload.followup2_comments !== existing.followup2_comments) {
          patch.followup2_comments = payload.followup2_comments;
        }

        const effectiveComments = userComments || existing.comments;
        const newStoredComments = encodeLeadComments(effectiveComments, {
          first_name: patch.first_name || existing.first_name,
          last_name: patch.last_name || existing.last_name,
          designation: patch.designation || existing.designation,
          mobile_phone: patch.mobile_phone || existing.mobile_phone,
          corporate_phone: patch.corporate_phone || existing.corporate_phone,
          contact_no: patch.contact_no || existing.contact_no
        });

        if (newStoredComments !== rawExisting.comments) {
          patch.comments = newStoredComments;
        }

        if (Object.keys(patch).length > 0) {
          let { data: updatedData, error: updateErr } = await supabase.from('leads').update(patch).eq('id', existing.id).select().single();
          if (updateErr && (updateErr.code === 'PGRST204' || updateErr.message?.includes('column') || updateErr.message?.includes('company'))) {
            const fallbackPatch = { ...patch };
            delete fallbackPatch.first_name;
            delete fallbackPatch.last_name;
            delete fallbackPatch.designation;
            delete fallbackPatch.mobile_phone;
            delete fallbackPatch.corporate_phone;
            delete fallbackPatch.contact_no;
            if (updateErr.message?.includes('company')) delete fallbackPatch.company;
            if (Object.keys(fallbackPatch).length > 0) {
              const retry = await supabase.from('leads').update(fallbackPatch).eq('id', existing.id).select().single();
              updatedData = retry.data;
            }
          }
          const finalLead = enrichLeadRecord(updatedData || { ...rawExisting, ...patch });
          return NextResponse.json({ success: true, updated: true, lead: finalLead });
        } else {
          return NextResponse.json({ success: true, duplicate: true, lead: existing });
        }
      }
    }

    let { data, error } = await supabase.from('leads').insert(payload).select().single();
    if (error && (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('company'))) {
      const fallbackPayload = { ...payload };
      delete fallbackPayload.first_name;
      delete fallbackPayload.last_name;
      delete fallbackPayload.designation;
      delete fallbackPayload.mobile_phone;
      delete fallbackPayload.corporate_phone;
      delete fallbackPayload.contact_no;
      if (error.message?.includes('company')) delete fallbackPayload.company;
      const retry = await supabase.from('leads').insert(fallbackPayload).select().single();
      error = retry.error;
      data = retry.data;
    }
    if (error) throw error;

    const returnLead = enrichLeadRecord(data || payload);
    return NextResponse.json({ success: true, lead: returnLead });
  } catch (err: any) {
    console.error('[API /api/sales-leads POST Error]:', err);
    return NextResponse.json({ error: err?.message || 'Server error' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const actor = await getSessionActor();
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.isAdmin && !actor.isManager) {
      return NextResponse.json({ error: 'Forbidden: Admin or Manager access required' }, { status: 403 });
    }

    const { id, patch } = await req.json();
    if (!id || !patch) {
      return NextResponse.json({ error: 'Missing id or patch' }, { status: 400 });
    }

    const sanitized: any = { ...patch };
    if ('connect_date' in sanitized) sanitized.connect_date = parseFlexibleDate(sanitized.connect_date);
    if ('date_of_connect' in sanitized && !('connect_date' in sanitized)) sanitized.connect_date = parseFlexibleDate(sanitized.date_of_connect);
    if ('followup2_date' in sanitized) sanitized.followup2_date = parseFlexibleDate(sanitized.followup2_date);
    if ('lead_date' in sanitized) sanitized.lead_date = parseFlexibleDate(sanitized.lead_date) || new Date().toISOString().split('T')[0];

    const supabase = createAdminClient();

    // Check if patch modifies metadata fields; if so, also encode into comments
    const hasMetaChanges = 'contact_no' in sanitized || 'contactNo' in sanitized ||
      'mobile_phone' in sanitized || 'mobilePhone' in sanitized ||
      'corporate_phone' in sanitized || 'corporatePhone' in sanitized ||
      'first_name' in sanitized || 'firstName' in sanitized ||
      'last_name' in sanitized || 'lastName' in sanitized ||
      'designation' in sanitized || 'comments' in sanitized;

    if (hasMetaChanges) {
      const { data: curLead } = await supabase.from('leads').select('*').eq('id', id).maybeSingle();
      if (curLead) {
        const decoded = enrichLeadRecord(curLead);
        const nextFn = ('first_name' in sanitized) ? cleanValue(sanitized.first_name) : (('firstName' in sanitized) ? cleanValue(sanitized.firstName) : decoded.first_name);
        const nextLn = ('last_name' in sanitized) ? cleanValue(sanitized.last_name) : (('lastName' in sanitized) ? cleanValue(sanitized.lastName) : decoded.last_name);
        const nextDes = ('designation' in sanitized) ? cleanValue(sanitized.designation) : decoded.designation;
        const nextMob = ('mobile_phone' in sanitized) ? cleanValue(sanitized.mobile_phone) : (('mobilePhone' in sanitized) ? cleanValue(sanitized.mobilePhone) : decoded.mobile_phone);
        const nextCorp = ('corporate_phone' in sanitized) ? cleanValue(sanitized.corporate_phone) : (('corporatePhone' in sanitized) ? cleanValue(sanitized.corporatePhone) : decoded.corporate_phone);
        const nextPh = nextMob || nextCorp || (('contact_no' in sanitized) ? cleanValue(sanitized.contact_no) : (('contactNo' in sanitized) ? cleanValue(sanitized.contactNo) : decoded.contact_no));
        const nextComm = ('comments' in sanitized) ? cleanValue(sanitized.comments) : decoded.comments;

        sanitized.comments = encodeLeadComments(nextComm, {
          first_name: nextFn,
          last_name: nextLn,
          designation: nextDes,
          mobile_phone: nextMob,
          corporate_phone: nextCorp,
          contact_no: nextPh
        });
      }
    }

    // Strip camelCase UI keys before hitting Postgres columns
    const dbPatch: any = { ...sanitized };
    delete dbPatch.firstName;
    delete dbPatch.lastName;
    delete dbPatch.contactNo;
    delete dbPatch.mobilePhone;
    delete dbPatch.corporatePhone;

    let { error } = await supabase.from('leads').update(dbPatch).eq('id', id);
    if (error && (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('company'))) {
      const fallback = { ...dbPatch };
      delete fallback.first_name;
      delete fallback.last_name;
      delete fallback.designation;
      delete fallback.mobile_phone;
      delete fallback.corporate_phone;
      delete fallback.contact_no;
      if (error.message?.includes('company')) delete fallback.company;
      const retry = await supabase.from('leads').update(fallback).eq('id', id);
      error = retry.error;
    }
    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[API /api/sales-leads PATCH Error]:', err);
    return NextResponse.json({ error: err?.message || 'Server error' }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const actor = await getSessionActor();
    if (!actor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!actor.isAdmin) {
      return NextResponse.json({ error: 'Forbidden: Only administrators can clear all leads.' }, { status: 403 });
    }

    const supabase = createAdminClient();
    const { error } = await supabase.from('leads').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    if (error) throw error;

    return NextResponse.json({ success: true, message: 'All leads successfully deleted' });
  } catch (err: any) {
    console.error('[API /api/sales-leads DELETE Error]:', err);
    return NextResponse.json({ error: err?.message || 'Server error' }, { status: 500 });
  }
}
