'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { BRANDS, FOLLOWUP_MEDIUMS, SOURCES, STAGES, STATUSES } from '@/lib/constants';
import { deriveStageFromStatus, describeActivity, fmtDateTime, formatMemberName, normalizeStageValue, normalizeStatusValue, today } from '@/lib/format';
import type { Activity, ExtraFollowup, Lead, Profile } from '@/lib/types';
import { encodeLeadComments, decodeLeadComments, parseFlexibleDate, sanitizeAndExtractEmail, sanitizeExternalUrl, isValidContactNo, normalizePhoneForDedupe } from '@/lib/metaHelper';
import { stripOptionalLeadColumns } from '@/lib/leadsRepo';
import { LinkedInIcon, OutlookIcon, WebsiteIcon } from './workspace/LeadCells';

type Form = {
  first_name: string; last_name: string; designation: string; mobile_phone: string; corporate_phone: string;
  linkedin_url: string; website_url: string;
  email: string; company: string; brand: string; owner_id: string; lead_date: string; lead_source: string; lead_stage: string;
  connect_date: string; connect_medium: string; comments: string;
  followup2_date: string; followup2_medium: string; followup2_comments: string;
  extra_followups: ExtraFollowup[];
  lead_status: string;
};

interface Props {
  open: boolean;
  lead: Lead | null;
  me: Profile;
  people: Profile[];
  isAdmin: boolean;
  isManager?: boolean;
  companies?: string[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function blank(me: Profile, people: Profile[], canManage: boolean): Form {
  const firstMember = people.find(p => (p.role === 'member' || p.role === 'manager') && p.active);
  const currentDate = today();
  return {
    first_name: '', last_name: '', designation: '', mobile_phone: '', corporate_phone: '',
    linkedin_url: '', website_url: '',
    email: '', company: '', brand: BRANDS[0], owner_id: canManage ? (firstMember?.id ?? me.id) : me.id,
    lead_date: currentDate, lead_source: SOURCES[0], lead_stage: 'Discovery',
    connect_date: '', connect_medium: '', comments: '',
    followup2_date: '', followup2_medium: '', followup2_comments: '',
    extra_followups: [],
    lead_status: 'New'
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

  const rawExtras =
    Array.isArray(l.extra_followups) && l.extra_followups.length > 0
      ? l.extra_followups
      : Array.isArray(meta.extra_followups) && meta.extra_followups.length > 0
      ? meta.extra_followups
      : cached.extraFollowups ?? [];
  const extraFollowups: ExtraFollowup[] = Array.isArray(rawExtras)
    ? rawExtras
        .filter((item: any) => item && typeof item === 'object')
        .map((item: any) => ({
          date: parseFlexibleDate(item.date) || item.date || '',
          medium: typeof item.medium === 'string' ? item.medium : '',
          comments: typeof item.comments === 'string' ? item.comments : ''
        }))
    : [];

  return {
    first_name: l.first_name || meta.first_name || cached.firstName || cached.first_name || '',
    last_name: l.last_name || meta.last_name || cached.lastName || cached.last_name || '',
    designation: l.designation || meta.designation || cached.designation || '',
    mobile_phone: mob,
    corporate_phone: corp,
    linkedin_url: sanitizeExternalUrl(l.linkedin_url || meta.linkedin_url || cached.linkedinUrl || cached.linkedin_url || ''),
    website_url: sanitizeExternalUrl(l.website_url || meta.website_url || cached.websiteUrl || cached.website_url || ''),
    email: l.email || '',
    company: l.company || cached.company || '',
    brand: l.brand || BRANDS[0],
    owner_id: l.owner_id,
    lead_date: l.lead_date,
    lead_source: l.lead_source,
    lead_stage: normalizeStageValue(l.lead_stage),
    connect_date: parseFlexibleDate(l.connect_date || (l as any).date_of_connect) || '',
    connect_medium: l.connect_medium || meta.connect_medium || cached.connectMedium || '',
    comments: cleanComments || '',
    followup2_date: parseFlexibleDate(l.followup2_date) || '',
    followup2_medium: l.followup2_medium || meta.followup2_medium || cached.followup2Medium || '',
    followup2_comments: l.followup2_comments ?? '',
    extra_followups: extraFollowups,
    lead_status: normalizeStatusValue(l.lead_status)
  };
}

export default function LeadEditor({ open, lead, me, people, isAdmin, isManager = false, companies = [], onClose, onSaved }: Props) {
  const canManage = isAdmin || isManager || me.role === 'manager';
  const supabase = useMemo(() => createClient(), []);
  const [f, setF] = useState<Form>(() => blank(me, people, canManage));
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [dup, setDup] = useState<string | null>(null);
  const [dupAck, setDupAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [history, setHistory] = useState<Activity[]>([]);
  const [showConnectPopup, setShowConnectPopup] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const connectDateRef = useRef<HTMLInputElement>(null);

  const requiresConnectDate = f.lead_status !== 'New' || f.lead_stage !== 'Discovery';

  const nameOf = (id: string) => people.find(p => p.id === id)?.full_name ?? (id === me.id ? me.full_name : 'Unknown');

  useEffect(() => {
    if (!open) return;
    setF(lead ? fromLead(lead) : blank(me, people, canManage));
    setErrors({}); setDup(null); setDupAck(false); setSaveError(''); setHistory([]); setShowConnectPopup(false);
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
      if (k === 'lead_status') {
        next.lead_stage = deriveStageFromStatus(String(v));
      }
      if (k === 'lead_stage' && (v === 'Closed Won' || v === 'Client' || v === 'Won')) next.lead_status = 'Opportunity';
      if (k === 'lead_stage' && (v === 'Closed Lost' || v === 'Lost')) next.lead_status = 'Postponed';
      if (((k === 'lead_status' && v !== 'New') || (k === 'lead_stage' && v !== 'Discovery')) && !next.connect_date) {
        next.connect_date = today();
      }
      return next;
    });
    if (k === 'connect_date' && v) {
      setErrors(prev => ({ ...prev, connect_date: undefined }));
    }
    if (k === 'email') { setDup(null); setDupAck(false); }
  };

  async function save(overrideConnectDate?: string) {
    const e: typeof errors = {};
    const email = sanitizeAndExtractEmail(f.email) || f.email.trim().toLowerCase();
    if (!email) e.email = 'Enter the lead\u2019s email.';
    else if (!EMAIL_RE.test(email)) e.email = 'This email looks incomplete. Check for a missing @ or domain.';
    if (!f.brand.trim()) e.brand = 'Select the brand.';
    if (!f.lead_date) e.lead_date = 'Pick the date the lead came in.';
    if (f.linkedin_url.trim() && !sanitizeExternalUrl(f.linkedin_url)) {
      e.linkedin_url = 'Enter a valid Personal LinkedIn URL (e.g. https://linkedin.com/in/username).';
    }
    if (f.website_url.trim() && !sanitizeExternalUrl(f.website_url)) {
      e.website_url = 'Enter a valid Website URL (e.g. https://company.com).';
    }
    const connectDateInput = (overrideConnectDate ?? f.connect_date).trim();
    const needsConnectDate = f.lead_status !== 'New' || f.lead_stage !== 'Discovery';
    if (needsConnectDate && !connectDateInput) {
      e.connect_date = 'Add Date of Connect when changing lead status.';
    }
    setErrors(e);
    if (Object.keys(e).length) {
      if (e.connect_date && !e.email && !e.brand && !e.lead_date) {
        setShowConnectPopup(true);
      }
      return;
    }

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
        try {
          const params = new URLSearchParams({ resource: 'check_duplicate', mobile: f.mobile_phone });
          if (lead?.id) params.set('excludeId', lead.id);
          const dupRes = await fetch(`/api/member-leads?${params.toString()}`, { cache: 'no-store' });
          if (dupRes.ok) {
            const dupData = await dupRes.json();
            const phoneHit = dupData?.mobileMatch;
            if (phoneHit) {
              setDup(`Lead with mobile number "${f.mobile_phone}" already exists in CRM for ${phoneHit.brand}, owned by ${phoneHit.owner_name} (stage: ${phoneHit.lead_stage}). Press save again to proceed anyway, or change the number.`);
              setDupAck(true);
              setBusy(false);
              return;
            }
          }
        } catch {}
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

    const targetDecoded = targetLead ? decodeLeadComments(targetLead.comments) : { comments: '', meta: {} as Record<string, any> };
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
    const effectiveLinkedinUrl = lead
      ? sanitizeExternalUrl(f.linkedin_url)
      : (sanitizeExternalUrl(f.linkedin_url) || sanitizeExternalUrl(targetLead?.linkedin_url || targetMeta.linkedin_url));
    const effectiveWebsiteUrl = lead
      ? sanitizeExternalUrl(f.website_url)
      : (sanitizeExternalUrl(f.website_url) || sanitizeExternalUrl(targetLead?.website_url || targetMeta.website_url));
    const effectiveCompany = (f.company.trim() || targetLead?.company || '').replace(/\s+/g, ' ').trim();
    const effectiveBrand = f.brand.trim() || targetLead?.brand || BRANDS[0];
    const effectiveLeadDate = f.lead_date || targetLead?.lead_date || today();
    const effectiveLeadSource = f.lead_source || targetLead?.lead_source || SOURCES[0];
    const effectiveLeadStatus = f.lead_status || targetLead?.lead_status || 'New';
    const rawStage = f.lead_stage || targetLead?.lead_stage || 'Discovery';
    const effectiveLeadStage = ['Discovery', 'Qualified', 'Opportunity'].includes(rawStage)
      ? deriveStageFromStatus(effectiveLeadStatus)
      : rawStage;
    const effectiveConnectDate = connectDateInput
      ? (parseFlexibleDate(connectDateInput) || connectDateInput)
      : (!lead && targetLead ? (parseFlexibleDate(targetLead?.connect_date || (targetLead as any)?.date_of_connect) || null) : null);
    const effectiveConnectMedium = lead
      ? f.connect_medium.trim()
      : (f.connect_medium.trim() || targetMeta.connect_medium || '');
    const effectiveFollowup2Date = f.followup2_date
      ? (parseFlexibleDate(f.followup2_date) || f.followup2_date)
      : (!lead && targetLead ? (parseFlexibleDate(targetLead?.followup2_date) || null) : null);
    const effectiveFollowup2Medium = lead
      ? f.followup2_medium.trim()
      : (f.followup2_medium.trim() || targetMeta.followup2_medium || '');
    const effectiveFollowup2Comments = lead
      ? (f.followup2_comments.trim() || null)
      : (f.followup2_comments.trim() || targetLead?.followup2_comments || null);
    const effectiveCleanComments = lead
      ? f.comments.trim()
      : (f.comments.trim() || targetDecoded.comments || '');
    const cleanedExtras = f.extra_followups
      .map(item => ({
        date: item.date ? (parseFlexibleDate(item.date) || item.date) : '',
        medium: (item.medium || '').trim(),
        comments: (item.comments || '').trim()
      }))
      .filter(item => Boolean(item.date || item.medium || item.comments));
    const effectiveExtraFollowups = lead
      ? cleanedExtras
      : (cleanedExtras.length > 0 ? cleanedExtras : (Array.isArray(targetMeta.extra_followups) ? targetMeta.extra_followups : []));

    const storedComments = encodeLeadComments(effectiveCleanComments, {
      first_name: effectiveFirstName,
      last_name: effectiveLastName,
      designation: effectiveDesignation,
      mobile_phone: effectiveMobilePhone,
      corporate_phone: effectiveCorporatePhone,
      contact_no: effectiveContactNo,
      linkedin_url: effectiveLinkedinUrl,
      website_url: effectiveWebsiteUrl,
      connect_medium: effectiveConnectMedium,
      followup2_medium: effectiveFollowup2Medium,
      extra_followups: effectiveExtraFollowups
    });

    const payload: any = {
      first_name: effectiveFirstName || null,
      last_name: effectiveLastName || null,
      designation: effectiveDesignation || null,
      mobile_phone: effectiveMobilePhone || null,
      corporate_phone: effectiveCorporatePhone || null,
      contact_no: effectiveContactNo || null,
      linkedin_url: effectiveLinkedinUrl || null,
      website_url: effectiveWebsiteUrl || null,
      email,
      company: effectiveCompany || null,
      brand: effectiveBrand,
      owner_id: canManage ? f.owner_id : (targetLead ? targetLead.owner_id : me.id),
      lead_date: effectiveLeadDate,
      lead_source: effectiveLeadSource,
      lead_stage: effectiveLeadStage,
      connect_date: effectiveConnectDate,
      connect_medium: effectiveConnectMedium || null,
      comments: storedComments || null,
      followup2_date: effectiveFollowup2Date,
      followup2_medium: effectiveFollowup2Medium || null,
      followup2_comments: effectiveFollowup2Comments,
      extra_followups: effectiveExtraFollowups,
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
        const fallbackPayload = stripOptionalLeadColumns(payload, error.message);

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
          linkedinUrl: effectiveLinkedinUrl,
          websiteUrl: effectiveWebsiteUrl,
          company: effectiveCompany,
          connectMedium: effectiveConnectMedium,
          followup2Medium: effectiveFollowup2Medium,
          extraFollowups: effectiveExtraFollowups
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
            <label className="f">
              <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span>Email</span>
                {EMAIL_RE.test(f.email.trim()) && (
                  <a
                    href={`mailto:${encodeURIComponent(f.email.trim())}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 11,
                      fontWeight: 700,
                      color: '#0078D4',
                      textDecoration: 'none'
                    }}
                  >
                    <OutlookIcon size={13} />
                    <span>Open in Outlook ↗</span>
                  </a>
                )}
              </span>
              <input ref={emailRef} type="email" value={f.email} onChange={e => set('email', e.target.value)} placeholder="name@company.com" />
              {errors.email && <span className="err">{errors.email}</span>}
            </label>
            <div className="grid2">
              <label className="f">Company Name
                <input
                  type="text"
                  list="lead-company-suggestions"
                  value={f.company}
                  onChange={e => set('company', e.target.value)}
                  placeholder="e.g. Acme Corp"
                />
                {companies.length > 0 && (
                  <datalist id="lead-company-suggestions">
                    {companies.map(c => <option key={c} value={c} />)}
                  </datalist>
                )}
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
              <label className="f">
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <LinkedInIcon size={14} />
                    <span>Personal LinkedIn URL</span>
                  </span>
                  {sanitizeExternalUrl(f.linkedin_url) && (
                    <a
                      href={sanitizeExternalUrl(f.linkedin_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 11, fontWeight: 700, color: '#0A66C2', textDecoration: 'none' }}
                    >
                      Open ↗
                    </a>
                  )}
                </span>
                <input
                  type="url"
                  value={f.linkedin_url}
                  onChange={e => set('linkedin_url', e.target.value)}
                  placeholder="https://www.linkedin.com/in/username"
                />
                {errors.linkedin_url && <span className="err">{errors.linkedin_url}</span>}
              </label>
              <label className="f">
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#0F766E' }}>
                    <WebsiteIcon size={14} />
                    <span style={{ color: 'inherit' }}>Website URL</span>
                  </span>
                  {sanitizeExternalUrl(f.website_url) && (
                    <a
                      href={sanitizeExternalUrl(f.website_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 11, fontWeight: 700, color: '#0F766E', textDecoration: 'none' }}
                    >
                      Open ↗
                    </a>
                  )}
                </span>
                <input
                  type="url"
                  value={f.website_url}
                  onChange={e => set('website_url', e.target.value)}
                  placeholder="https://company.com"
                />
                {errors.website_url && <span className="err">{errors.website_url}</span>}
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
            <div className="grid2">
              <label className="f">
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>
                    Date of Connect
                    {requiresConnectDate && <span style={{ color: 'var(--danger)', marginLeft: 4 }}>*</span>}
                  </span>
                  {f.connect_date && (
                    <button type="button" className="linkish" style={{ fontSize: 11, color: 'var(--muted)' }} onClick={() => set('connect_date', '')}>
                      Clear
                    </button>
                  )}
                </span>
                <input
                  ref={connectDateRef}
                  type="date"
                  required={requiresConnectDate}
                  value={f.connect_date}
                  onChange={e => set('connect_date', e.target.value)}
                />
                {errors.connect_date && <span className="err">{errors.connect_date}</span>}
              </label>
              <label className="f">Medium
                <select
                  value={f.connect_medium}
                  onChange={e => {
                    const val = e.target.value;
                    set('connect_medium', val);
                    if (val && !f.connect_date) set('connect_date', today());
                  }}
                >
                  <option value="">Select medium…</option>
                  {FOLLOWUP_MEDIUMS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </label>
            </div>
            <label className="f">Comments
              <textarea
                value={f.comments}
                onChange={e => {
                  const val = e.target.value;
                  set('comments', val);
                  if (val.trim() && !f.connect_date) set('connect_date', today());
                }}
                placeholder="What was discussed on the first call or meeting"
              />
            </label>
          </fieldset>

          <fieldset className="fgroup">
            <legend>Follow-up 2</legend>
            <div className="grid2">
              <label className="f">
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Follow-up 2 Date</span>
                  {f.followup2_date && (
                    <button type="button" className="linkish" style={{ fontSize: 11, color: 'var(--muted)' }} onClick={() => set('followup2_date', '')}>
                      Clear
                    </button>
                  )}
                </span>
                <input type="date" value={f.followup2_date} onChange={e => set('followup2_date', e.target.value)} />
              </label>
              <label className="f">Medium
                <select
                  value={f.followup2_medium}
                  onChange={e => {
                    const val = e.target.value;
                    set('followup2_medium', val);
                    if (val && !f.followup2_date) set('followup2_date', today());
                  }}
                >
                  <option value="">Select medium…</option>
                  {FOLLOWUP_MEDIUMS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </label>
            </div>
            <label className="f">Comments
              <textarea
                value={f.followup2_comments}
                onChange={e => {
                  const val = e.target.value;
                  set('followup2_comments', val);
                  if (val.trim() && !f.followup2_date) set('followup2_date', today());
                }}
                placeholder="Notes from the second follow-up"
              />
            </label>
          </fieldset>

          {f.extra_followups.map((fu, idx) => (
            <fieldset className="fgroup" key={idx}>
              <legend style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                <span>Follow-up {idx + 3}</span>
                <button
                  type="button"
                  className="linkish"
                  style={{ fontSize: 11.5, color: 'var(--danger)', fontWeight: 700 }}
                  onClick={() =>
                    setF(prev => ({
                      ...prev,
                      extra_followups: prev.extra_followups.filter((_, i) => i !== idx)
                    }))
                  }
                >
                  Remove
                </button>
              </legend>
              <div className="grid2">
                <label className="f">
                  <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Follow-up {idx + 3} Date</span>
                    {fu.date && (
                      <button
                        type="button"
                        className="linkish"
                        style={{ fontSize: 11, color: 'var(--muted)' }}
                        onClick={() =>
                          setF(prev => ({
                            ...prev,
                            extra_followups: prev.extra_followups.map((item, i) =>
                              i === idx ? { ...item, date: '' } : item
                            )
                          }))
                        }
                      >
                        Clear
                      </button>
                    )}
                  </span>
                  <input
                    type="date"
                    value={fu.date}
                    onChange={e =>
                      setF(prev => ({
                        ...prev,
                        extra_followups: prev.extra_followups.map((item, i) =>
                          i === idx ? { ...item, date: e.target.value } : item
                        )
                      }))
                    }
                  />
                </label>
                <label className="f">Medium
                  <select
                    value={fu.medium || ''}
                    onChange={e =>
                      setF(prev => ({
                        ...prev,
                        extra_followups: prev.extra_followups.map((item, i) =>
                          i === idx
                            ? { ...item, medium: e.target.value, date: item.date || today() }
                            : item
                        )
                      }))
                    }
                  >
                    <option value="">Select medium…</option>
                    {FOLLOWUP_MEDIUMS.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </label>
              </div>
              <label className="f">Comments
                <textarea
                  value={fu.comments}
                  onChange={e =>
                    setF(prev => ({
                      ...prev,
                      extra_followups: prev.extra_followups.map((item, i) =>
                        i === idx
                          ? { ...item, comments: e.target.value, date: item.date || today() }
                          : item
                      )
                    }))
                  }
                  placeholder={`Notes from follow-up ${idx + 3}`}
                />
              </label>
            </fieldset>
          ))}

          <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: 14 }}>
            <button
              type="button"
              className="btn outline"
              style={{ fontSize: 12.5, padding: '7px 14px', fontWeight: 700 }}
              onClick={() =>
                setF(prev => ({
                  ...prev,
                  extra_followups: [...prev.extra_followups, { date: '', medium: '', comments: '' }]
                }))
              }
            >
              + Add follow ups
            </button>
          </div>

          <fieldset className="fgroup">
            <legend>Outcome</legend>
            <label className="f">Lead Status
              <select value={f.lead_status} onChange={e => set('lead_status', e.target.value)}>
                {STATUSES.map(s => <option key={s}>{s}</option>)}
              </select>
              <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                Lead Stage auto-syncs to <strong>{f.lead_stage}</strong>
              </span>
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
            <button className="btn primary" type="button" onClick={() => save()} disabled={busy}>
              {busy ? 'Saving…' : lead ? 'Save changes' : 'Add lead'}
            </button>
          </div>
        </div>
      </aside>

      {showConnectPopup && (
        <>
          <div
            className="scrim open"
            style={{ zIndex: 1090 }}
            onClick={() => setShowConnectPopup(false)}
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="connect-required-title"
            style={{
              position: 'fixed',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              zIndex: 1100,
              background: '#FFFFFF',
              border: '1px solid #FECACA',
              borderRadius: 16,
              padding: 24,
              width: 'min(430px, 92vw)',
              boxShadow: '0 24px 48px -12px rgba(15, 23, 42, 0.28)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <span style={{
                width: 38, height: 38, borderRadius: 10, background: '#FEF3C7', color: '#D97706',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 18
              }}>
                📅
              </span>
              <h3 id="connect-required-title" style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#0F172A' }}>
                Add Date of Contact
              </h3>
            </div>
            <p style={{ margin: '0 0 18px 0', fontSize: 13.5, color: '#475569', lineHeight: 1.5 }}>
              Lead status <strong>{f.lead_status}</strong>
              {f.lead_stage !== 'Discovery' ? ` (Stage: ${f.lead_stage})` : ''} update karne ke liye{' '}
              <strong>Date of Connect</strong> mandatory hai. Please add Date of Contact before saving.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setShowConnectPopup(false);
                  setTimeout(() => {
                    connectDateRef.current?.focus();
                    connectDateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 50);
                }}
              >
                Pick Date Manually
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  const nowDate = today();
                  set('connect_date', nowDate);
                  setShowConnectPopup(false);
                  save(nowDate);
                }}
              >
                Use Today ({today()}) &amp; Save
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
