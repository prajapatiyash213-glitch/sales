'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { BRANDS, SOURCES, STAGES, STATUSES } from '@/lib/constants';
import { describeActivity, fmtDateTime, formatMemberName, normalizeStageValue, normalizeStatusValue, today } from '@/lib/format';
import type { Activity, Lead, Profile } from '@/lib/types';
import { encodeLeadComments, decodeLeadComments, parseFlexibleDate, sanitizeAndExtractEmail, isValidContactNo, normalizePhoneForDedupe } from '@/lib/metaHelper';

type Form = {
  first_name: string; last_name: string; designation: string; mobile_phone: string; corporate_phone: string;
  email: string; company: string; brand: string; owner_id: string; lead_date: string; lead_source: string; lead_stage: string;
  connect_date: string; comments: string; followup2_date: string; followup2_comments: string; lead_status: string;
};

interface Props {
  open: boolean;
  lead: Lead | null;
  me: Profile;
  people: Profile[];
  isAdmin: boolean;
  isManager?: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function blank(me: Profile, people: Profile[], canManage: boolean): Form {
  const firstMember = people.find(p => (p.role === 'member' || p.role === 'manager') && p.active);
  return {
    first_name: '', last_name: '', designation: '', mobile_phone: '', corporate_phone: '',
    email: '', company: '', brand: BRANDS[0], owner_id: canManage ? (firstMember?.id ?? me.id) : me.id,
    lead_date: today(), lead_source: SOURCES[0], lead_stage: 'Discovery',
    connect_date: '', comments: '', followup2_date: '', followup2_comments: '', lead_status: 'New'
  };
}

function fromLead(l: Lead): Form {
  const { comments: cleanComments, meta } = decodeLeadComments(l.comments);
  let cached: any = {};
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem('sales_lead_metadata_cache_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        cached = (l.id ? parsed[l.id] : null) || (l.email ? parsed[l.email.toLowerCase()] : null) || {};
      }
    } catch {}
  }

  const hasExplicitSplit =
    'mobile_phone' in meta ||
    'corporate_phone' in meta ||
    Boolean(l.mobile_phone || l.corporate_phone || cached.mobilePhone || cached.mobile_phone || cached.corporatePhone || cached.corporate_phone);

  const rawMob = l.mobile_phone || meta.mobile_phone || cached.mobilePhone || cached.mobile_phone || '';
  const rawCorp = l.corporate_phone || meta.corporate_phone || cached.corporatePhone || cached.corporate_phone || '';
  const rawLegacy = l.contact_no || meta.contact_no || cached.contactNo || cached.contact_no || '';

  let mob = isValidContactNo(rawMob) ? rawMob : '';
  const corp = isValidContactNo(rawCorp) ? rawCorp : '';
  if (!hasExplicitSplit && !mob && !corp && isValidContactNo(rawLegacy)) {
    mob = rawLegacy;
  }

  return {
    first_name: l.first_name || meta.first_name || cached.firstName || cached.first_name || '',
    last_name: l.last_name || meta.last_name || cached.lastName || cached.last_name || '',
    designation: l.designation || meta.designation || cached.designation || '',
    mobile_phone: mob,
    corporate_phone: corp,
    email: l.email || '',
    company: l.company || cached.company || '',
    brand: l.brand || BRANDS[0],
    owner_id: l.owner_id,
    lead_date: l.lead_date,
    lead_source: l.lead_source,
    lead_stage: normalizeStageValue(l.lead_stage),
    connect_date: parseFlexibleDate(l.connect_date || (l as any).date_of_connect) || '',
    comments: cleanComments || '',
    followup2_date: parseFlexibleDate(l.followup2_date) || '',
    followup2_comments: l.followup2_comments ?? '',
    lead_status: normalizeStatusValue(l.lead_status)
  };
}

export default function LeadEditor({ open, lead, me, people, isAdmin, isManager = false, onClose, onSaved }: Props) {
  const canManage = isAdmin || isManager || me.role === 'manager';
  const supabase = useMemo(() => createClient(), []);
  const [f, setF] = useState<Form>(() => blank(me, people, canManage));
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [dup, setDup] = useState<string | null>(null);
  const [dupAck, setDupAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [history, setHistory] = useState<Activity[]>([]);
  const emailRef = useRef<HTMLInputElement>(null);

  const nameOf = (id: string) => people.find(p => p.id === id)?.full_name ?? (id === me.id ? me.full_name : 'Unknown');

  useEffect(() => {
    if (!open) return;
    setF(lead ? fromLead(lead) : blank(me, people, canManage));
    setErrors({}); setDup(null); setDupAck(false); setSaveError(''); setHistory([]);
    const t = setTimeout(() => emailRef.current?.focus(), 60);
    if (lead) {
      supabase.from('lead_activity').select('*').eq('lead_id', lead.id)
        .order('created_at', { ascending: false }).limit(8)
        .then(({ data }: any) => setHistory((data as Activity[]) ?? []));
    }
    return () => clearTimeout(t);
    // Reset only when the drawer opens or a different lead is chosen —
    // not on background refreshes, so typing is never wiped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lead?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF(prev => {
      const next = { ...prev, [k]: v };
      if (k === 'lead_stage' && (v === 'Closed Won' || v === 'Client' || v === 'Won')) next.lead_status = 'Opportunity';
      if (k === 'lead_stage' && (v === 'Closed Lost' || v === 'Lost')) next.lead_status = 'Postponed';
      return next;
    });
    if (k === 'email') { setDup(null); setDupAck(false); }
  };

  async function save() {
    const e: typeof errors = {};
    const email = sanitizeAndExtractEmail(f.email) || f.email.trim().toLowerCase();
    if (!email) e.email = 'Enter the lead\u2019s email.';
    else if (!EMAIL_RE.test(email)) e.email = 'This email looks incomplete. Check for a missing @ or domain.';
    if (!f.brand.trim()) e.brand = 'Select the brand.';
    if (!f.lead_date) e.lead_date = 'Pick the date the lead came in.';
    setErrors(e);
    if (Object.keys(e).length) return;

    setBusy(true); setSaveError('');

    if (!dupAck) {
      const { data } = await supabase.rpc('find_duplicate_lead', { p_email: email, p_exclude: lead?.id ?? null });
      const hit = Array.isArray(data) ? data[0] : null;
      if (hit) {
        setDup(`Lead with email "${email}" already exists for ${hit.brand}, owned by ${hit.owner_name} (stage: ${hit.lead_stage}). Press save again to proceed anyway, or change the email.`);
        setDupAck(true);
        setBusy(false);
        return;
      }

      const normMobile = normalizePhoneForDedupe(f.mobile_phone);
      if (normMobile) {
        const { data: allLeadsData } = await supabase.from('leads').select('id, brand, owner_id, lead_stage, comments').neq('id', lead?.id || '00000000-0000-0000-0000-000000000000').limit(2000);
        if (allLeadsData) {
          const phoneHit = allLeadsData.find((al: any) => {
            const decoded = decodeLeadComments(al.comments);
            const existingMob = decoded.meta.mobile_phone || (!decoded.meta.corporate_phone ? decoded.meta.contact_no : '');
            return normalizePhoneForDedupe(existingMob) === normMobile;
          });
          if (phoneHit) {
            const ownerName = nameOf(phoneHit.owner_id);
            setDup(`Lead with mobile number "${f.mobile_phone}" already exists in CRM for ${phoneHit.brand}, owned by ${ownerName} (stage: ${phoneHit.lead_stage}). Press save again to proceed anyway, or change the number.`);
            setDupAck(true);
            setBusy(false);
            return;
          }
        }
      }
    }

    let targetLead = lead;
    let wasExistingDuplicate = false;
    if (!targetLead) {
      const { data: existingLeads } = await supabase.from('leads').select('*').eq('email', email).limit(1);
      if (existingLeads && existingLeads.length > 0) {
        targetLead = existingLeads[0];
        wasExistingDuplicate = true;
      }
    }

    const targetDecoded = targetLead ? decodeLeadComments(targetLead.comments) : { comments: '', meta: {} as Record<string, string> };
    const targetMeta = targetDecoded.meta || {};

    const effectiveFirstName = f.first_name.trim() || targetLead?.first_name || targetMeta.first_name || '';
    const effectiveLastName = f.last_name.trim() || targetLead?.last_name || targetMeta.last_name || '';
    const effectiveDesignation = f.designation.trim() || targetLead?.designation || targetMeta.designation || '';
    const effectiveMobilePhone = targetLead && !lead
      ? (f.mobile_phone.trim() || targetLead?.mobile_phone || targetMeta.mobile_phone || '')
      : f.mobile_phone.trim();
    const effectiveCorporatePhone = targetLead && !lead
      ? (f.corporate_phone.trim() || targetLead?.corporate_phone || targetMeta.corporate_phone || '')
      : f.corporate_phone.trim();
    const effectiveContactNo = effectiveMobilePhone || effectiveCorporatePhone || '';
    const effectiveCompany = f.company.trim() || targetLead?.company || '';
    const effectiveBrand = f.brand.trim() || targetLead?.brand || BRANDS[0];
    const effectiveLeadDate = f.lead_date || targetLead?.lead_date || today();
    const effectiveLeadSource = f.lead_source || targetLead?.lead_source || SOURCES[0];
    const effectiveLeadStage = f.lead_stage || targetLead?.lead_stage || 'Discovery';
    const effectiveLeadStatus = f.lead_status || targetLead?.lead_status || 'New';
    const effectiveConnectDate = parseFlexibleDate(f.connect_date) || parseFlexibleDate(targetLead?.connect_date || (targetLead as any)?.date_of_connect) || null;
    const effectiveFollowup2Date = parseFlexibleDate(f.followup2_date) || parseFlexibleDate(targetLead?.followup2_date) || null;
    const effectiveFollowup2Comments = f.followup2_comments.trim() || targetLead?.followup2_comments || null;
    const effectiveCleanComments = f.comments.trim() || targetDecoded.comments || '';

    const storedComments = encodeLeadComments(effectiveCleanComments, {
      first_name: effectiveFirstName,
      last_name: effectiveLastName,
      designation: effectiveDesignation,
      mobile_phone: effectiveMobilePhone,
      corporate_phone: effectiveCorporatePhone,
      contact_no: effectiveContactNo
    });

    const payload: any = {
      first_name: effectiveFirstName || null,
      last_name: effectiveLastName || null,
      designation: effectiveDesignation || null,
      mobile_phone: effectiveMobilePhone || null,
      corporate_phone: effectiveCorporatePhone || null,
      contact_no: effectiveContactNo || null,
      email,
      company: effectiveCompany || null,
      brand: effectiveBrand,
      owner_id: canManage ? f.owner_id : (targetLead ? targetLead.owner_id : me.id),
      lead_date: effectiveLeadDate,
      lead_source: effectiveLeadSource,
      lead_stage: effectiveLeadStage,
      connect_date: effectiveConnectDate,
      comments: storedComments || null,
      followup2_date: effectiveFollowup2Date,
      followup2_comments: effectiveFollowup2Comments,
      lead_status: effectiveLeadStatus
    };

    let savedLead: any = null;
    let error: any = null;

    if (!isAdmin && ((targetLead && targetLead.owner_id !== me.id) || isManager || me.role === 'manager')) {
      // Saving shared/team lead as member or manager — save via authenticated server endpoint
      try {
        const res = await fetch('/api/member-leads', {
          method: targetLead ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            targetLead
              ? { id: targetLead.id, patch: payload }
              : { action: 'create_lead', payload }
          )
        });
        const resData = await res.json();
        if (!res.ok) {
          error = { message: resData?.error || 'Could not save lead' };
        } else {
          savedLead = resData.lead;
        }
      } catch (err: any) {
        error = { message: err?.message || 'Could not save lead' };
      }
    } else {
      const res = targetLead
        ? await supabase.from('leads').update(payload).eq('id', targetLead.id).select().maybeSingle()
        : await supabase.from('leads').insert(payload).select().maybeSingle();
      savedLead = res.data;
      error = res.error;

      if (error && (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('company'))) {
        const fallbackPayload = { ...payload };
        delete fallbackPayload.first_name;
        delete fallbackPayload.last_name;
        delete fallbackPayload.designation;
        delete fallbackPayload.mobile_phone;
        delete fallbackPayload.corporate_phone;
        delete fallbackPayload.contact_no;
        if (error.message?.includes('company')) delete fallbackPayload.company;

        const retry = targetLead
          ? await supabase.from('leads').update(fallbackPayload).eq('id', targetLead.id).select().maybeSingle()
          : await supabase.from('leads').insert(fallbackPayload).select().maybeSingle();
        error = retry.error;
        savedLead = retry.data;
      }
    }

    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('sales_lead_metadata_cache_v1');
        const cache = raw ? JSON.parse(raw) : {};
        const metaKey = savedLead?.id || targetLead?.id || email;
        const metaData = {
          firstName: effectiveFirstName,
          lastName: effectiveLastName,
          designation: effectiveDesignation,
          mobilePhone: effectiveMobilePhone,
          corporatePhone: effectiveCorporatePhone,
          contactNo: effectiveContactNo,
          company: effectiveCompany
        };
        cache[metaKey] = metaData;
        cache[email] = metaData;
        localStorage.setItem('sales_lead_metadata_cache_v1', JSON.stringify(cache));
      } catch {}
    }

    setBusy(false);
    if (error) {
      if (error.code === '23514' || error.message?.includes('check constraint') || error.message?.includes('email_format')) {
        setSaveError(`Database constraint error: The email address is invalid or your Supabase database has an active email_format constraint. Run this command in Supabase SQL Editor to allow all emails:\nALTER TABLE public.leads DROP CONSTRAINT IF EXISTS email_format;\nALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_lead_stage_check;\nALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_lead_status_check;`);
      } else {
        setSaveError(`Could not save: ${error.message}`);
      }
      return;
    }
    
    const isReallocation = targetLead && canManage && targetLead.owner_id !== f.owner_id;
    const newOwnerName = people.find(p => p.id === f.owner_id)?.full_name || 'sales member';
    const msg = wasExistingDuplicate
      ? `Existing lead found for ${email} — updated with the latest details.`
      : targetLead
      ? (isReallocation ? `Lead allotted to ${newOwnerName}` : 'Changes saved')
      : 'Lead added';

    onSaved(msg);
    onClose();
  }

  async function remove() {
    if (!lead || !confirm(`Delete ${lead.company || lead.brand}? This removes the lead for everyone.`)) return;
    setBusy(true);
    const { error } = await supabase.from('leads').delete().eq('id', lead.id);
    setBusy(false);
    if (error) { setSaveError(`Could not delete: ${error.message}`); return; }
    onSaved('Lead deleted');
    onClose();
  }

  const owners = people.filter(p => p.active || p.id === f.owner_id);

  return (
    <>
      <div className={`scrim ${open ? 'open' : ''}`} onClick={onClose} />
      <aside className={`drawer ${open ? 'open' : ''}`} aria-hidden={!open} role="dialog" aria-labelledby="drTitle">
        <div className="dr-head">
          <h2 id="drTitle">{lead ? 'Edit lead' : 'Add lead'}</h2>
          <button className="btn ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form className="dr-body" noValidate onSubmit={e => { e.preventDefault(); save(); }}>
          {dup && <div className="warn show"><strong>This email is already in the pipeline.</strong> {dup}</div>}
          {saveError && <div className="alert" role="alert">{saveError}</div>}

          <fieldset className="fgroup">
            <legend>Lead details</legend>
            <div className="grid2">
              <label className="f">First Name
                <input type="text" value={f.first_name} onChange={e => set('first_name', e.target.value)} placeholder="e.g. John" />
              </label>
              <label className="f">Last Name
                <input type="text" value={f.last_name} onChange={e => set('last_name', e.target.value)} placeholder="e.g. Doe" />
              </label>
            </div>
            <label className="f">Designation / Role
              <input type="text" value={f.designation} onChange={e => set('designation', e.target.value)} placeholder="e.g. VP, CTO, Marketing Head" />
            </label>
            <div className="grid2">
              <label className="f">Mobile Phone
                <input type="tel" value={f.mobile_phone} onChange={e => set('mobile_phone', e.target.value)} placeholder="e.g. +91 98765 43210" />
              </label>
              <label className="f">Corporate Phone
                <input type="tel" value={f.corporate_phone} onChange={e => set('corporate_phone', e.target.value)} placeholder="e.g. +1 555-019-2834" />
              </label>
            </div>
            <label className="f">Email
              <input ref={emailRef} type="email" value={f.email} onChange={e => set('email', e.target.value)} placeholder="name@company.com" />
              {errors.email && <span className="err">{errors.email}</span>}
            </label>
            <div className="grid2">
              <label className="f">Company Name
                <input type="text" value={f.company} onChange={e => set('company', e.target.value)} placeholder="e.g. Acme Corp" />
              </label>
              <label className="f">Brand
                <select value={f.brand} onChange={e => set('brand', e.target.value)}>
                  {BRANDS.map(b => <option key={b} value={b}>{b}</option>)}
                  {!BRANDS.includes(f.brand) && f.brand && <option value={f.brand}>{f.brand}</option>}
                </select>
                {errors.brand && <span className="err">{errors.brand}</span>}
              </label>
            </div>
            <div className="grid2">
              <label className="f">Ownership
                <select value={f.owner_id} disabled={!canManage} onChange={e => set('owner_id', e.target.value)}>
                  {(canManage ? owners : [me]).map(p => (
                    <option key={p.id} value={p.id}>{formatMemberName(p)}</option>
                  ))}
                </select>
              </label>
              <label className="f">Lead Date
                <input type="date" value={f.lead_date} onChange={e => set('lead_date', e.target.value)} />
                {errors.lead_date && <span className="err">{errors.lead_date}</span>}
              </label>
            </div>
            <div className="grid2">
              <label className="f">Lead Source
                <select value={f.lead_source} onChange={e => set('lead_source', e.target.value)}>
                  {[...new Set([...SOURCES, f.lead_source])].map(s => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="f">Lead Stage
                <select value={f.lead_stage} onChange={e => set('lead_stage', e.target.value)}>
                  {STAGES.map(s => <option key={s.key}>{s.key}</option>)}
                </select>
              </label>
            </div>
          </fieldset>

          <fieldset className="fgroup">
            <legend>First connect</legend>
            <label className="f">Date of Connect
              <input type="date" value={f.connect_date} onChange={e => set('connect_date', e.target.value)} />
            </label>
            <label className="f">Comments
              <textarea value={f.comments} onChange={e => set('comments', e.target.value)} placeholder="What was discussed on the first call or meeting" />
            </label>
          </fieldset>

          <fieldset className="fgroup">
            <legend>Follow-up 2</legend>
            <label className="f">Follow-up 2 Date
              <input type="date" value={f.followup2_date} onChange={e => set('followup2_date', e.target.value)} />
            </label>
            <label className="f">Comments
              <textarea value={f.followup2_comments} onChange={e => set('followup2_comments', e.target.value)} placeholder="Notes from the second follow-up" />
            </label>
          </fieldset>

          <fieldset className="fgroup">
            <legend>Outcome</legend>
            <label className="f">Lead Status
              <select value={f.lead_status} onChange={e => set('lead_status', e.target.value)}>
                {STATUSES.map(s => <option key={s}>{s}</option>)}
              </select>
            </label>
          </fieldset>

          {lead && (
            <div className="history">
              <strong>Recent changes</strong>
              {history.length ? (
                <ul>{history.map(h => (
                  <li key={h.id}>{h.actor_name ?? 'Someone'}: {describeActivity(h, nameOf)} <span>({fmtDateTime(h.created_at)})</span></li>
                ))}</ul>
              ) : <div>No changes recorded yet.</div>}
            </div>
          )}
          <button type="submit" hidden />
        </form>
        <div className="dr-foot">
          {lead && isAdmin
            ? <button className="btn danger" type="button" onClick={remove} disabled={busy}>Delete lead</button>
            : <span />}
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn" type="button" onClick={onClose}>Cancel</button>
            <button className="btn primary" type="button" onClick={save} disabled={busy}>
              {busy ? 'Saving…' : lead ? 'Save changes' : 'Add lead'}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
