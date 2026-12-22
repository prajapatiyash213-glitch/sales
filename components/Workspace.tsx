'use client';
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { createClient } from '@/lib/supabase/client';
import { BRANDS, SOURCES, STAGES, STATUSES } from '@/lib/constants';
import { deriveStageFromStatus, downloadLeadsCsv, displayCompany, fmtDate, formatMemberName, initials, isAttendedLead, isPendingFollowup, isOverdue, normalizeStageValue, normalizeStatusValue, today } from '@/lib/format';
import { isValidContactNo } from '@/lib/metaHelper';
import type { Lead, Profile } from '@/lib/types';
import LeadEditor from './LeadEditor';
import ImportModal from './ImportModal';
import { useToast } from './Toast';
import { FollowUp, LeadProfileIcons, OutlookEmailCell, StagePill, StatusPill, statusClass } from './workspace/LeadCells';

interface Props {
  leads: Lead[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  me: Profile;
  people: Profile[];
  isAdmin: boolean;
  isManager?: boolean;
  initialOwner?: string;
  initialAttendedOnly?: boolean;
  initialStatus?: string;
}

export default function Workspace({ leads, loading, error, reload, me, people, isAdmin, isManager = false, initialOwner, initialAttendedOnly, initialStatus }: Props) {
  const canManage = isAdmin || Boolean(isManager) || me.role === 'manager';
  const supabase = useMemo(() => createClient(), []);
  const toast = useToast();
  const [view, setView] = useState<'table' | 'grid'>('table');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState(initialOwner ?? 'all');
  const [companyFilter, setCompanyFilter] = useState('all');
  const [designationFilter, setDesignationFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [source, setSource] = useState('all');
  const [status, setStatus] = useState(initialStatus ?? 'all');
  const [stage, setStage] = useState<string | null>(null);
  const [pendingOnly, setPendingOnly] = useState(false);
  const [attendedOnly, setAttendedOnly] = useState(initialAttendedOnly ?? false);
  const [editor, setEditor] = useState<{ open: boolean; lead: Lead | null }>({ open: false, lead: null });
  const [importOpen, setImportOpen] = useState(false);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(new Set());
  const [bulkTargetOwnerId, setBulkTargetOwnerId] = useState<string>('');
  const [transferring, setTransferring] = useState(false);
  const [companyTransferOpen, setCompanyTransferOpen] = useState(false);
  const [transferCompanies, setTransferCompanies] = useState<string[]>([]);
  const [transferCompanySearch, setTransferCompanySearch] = useState('');
  const [transferFromOwner, setTransferFromOwner] = useState<string>('all');
  const [transferTargetOwner, setTransferTargetOwner] = useState<string>('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  useEffect(() => {
    setPage(1);
  }, [q, owner, companyFilter, designationFilter, brandFilter, source, status, stage, pendingOnly, attendedOnly]);

  const handleBulkTransferIds = async (idsArray: string[], targetOwnerId: string, label: string) => {
    if (!canManage || idsArray.length === 0 || !targetOwnerId) return;
    const targetName = formatMemberName(people.find(p => p.id === targetOwnerId), 'selected member');
    if (!confirm(`Transfer ${idsArray.length} ${idsArray.length === 1 ? 'lead' : 'leads'} (${label}) to ${targetName}?`)) {
      return;
    }
    setTransferring(true);
    try {
      if (!isAdmin && canManage) {
        const res = await fetch('/api/member-leads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'bulk_transfer', ids: idsArray, owner_id: targetOwnerId })
        });
        const resJson = await res.json();
        if (!res.ok) throw new Error(resJson?.error || 'Could not transfer leads');
      } else {
        for (let i = 0; i < idsArray.length; i += 100) {
          const chunk = idsArray.slice(i, i + 100);
          const { error } = await supabase.from('leads').update({ owner_id: targetOwnerId }).in('id', chunk);
          if (error) throw error;
        }
      }
      toast.show(`Successfully transferred ${idsArray.length} leads to ${targetName}.`);
      setSelectedLeadIds(new Set());
      setCompanyTransferOpen(false);
      setTransferCompanies([]);
      await reload();
    } catch (err: any) {
      toast.show(`Failed to transfer leads: ${err?.message || 'Unknown error'}`);
    } finally {
      setTransferring(false);
    }
  };

  const handleBulkDelete = async () => {
    if (!isAdmin || selectedLeadIds.size === 0) return;
    const count = selectedLeadIds.size;
    if (!confirm(`Are you sure you want to permanently delete the selected ${count} ${count === 1 ? 'lead' : 'leads'}?\n\nThis action cannot be undone.`)) {
      return;
    }
    const idsArray = Array.from(selectedLeadIds);
    try {
      for (let i = 0; i < idsArray.length; i += 100) {
        const chunk = idsArray.slice(i, i + 100);
        const { error } = await supabase.from('leads').delete().in('id', chunk);
        if (error) throw error;
      }

      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('sales_lead_metadata_cache_v1');
          if (raw) {
            const cache = JSON.parse(raw);
            idsArray.forEach(id => {
              delete cache[id];
            });
            localStorage.setItem('sales_lead_metadata_cache_v1', JSON.stringify(cache));
          }
        } catch {}
      }

      toast.show(`Successfully deleted ${count} ${count === 1 ? 'lead' : 'leads'}.`);
      setSelectedLeadIds(new Set());
      await reload();
    } catch (err: any) {
      toast.show(`Failed to delete leads: ${err?.message || 'Unknown error'}`);
    }
  };

  const handleClearAllLeads = async () => {
    if (!isAdmin) {
      toast.show('Permission denied: Only administrators can clear all leads data.');
      return;
    }
    setClearing(true);
    try {
      const { error } = await supabase.from('leads').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      if (error) {
        const res = await fetch('/api/sales-leads', { method: 'DELETE' });
        const resData = await res.json();
        if (!res.ok || resData.error) {
          throw new Error(resData.error || error.message);
        }
      }

      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem('last_uploaded_sales_lead_file');
          localStorage.removeItem('sales_lead_metadata_cache_v1');
        } catch {
          // ignore
        }
      }

      toast.show('All leads have been successfully cleared.');
      setClearModalOpen(false);
      await reload();
    } catch (err: any) {
      toast.show(`Failed to clear leads: ${err?.message || 'Unknown error'}`);
    } finally {
      setClearing(false);
    }
  };

  const nameOf = (id: string) => {
    const p = people.find(item => item.id === id) ?? (id === me.id ? me : null);
    return formatMemberName(p, 'Unknown');
  };
  const ownerIdsWithLeads = useMemo(() => new Set(leads.map(l => l.owner_id)), [leads]);
  const members = useMemo(
    () => people.filter(p => p.role === 'member' || p.role === 'manager' || ownerIdsWithLeads.has(p.id)),
    [people, ownerIdsWithLeads]
  );

  const companies = useMemo(() => {
    const set = new Set<string>();
    leads.forEach(l => {
      const c = displayCompany(l);
      if (c && c !== '—' && c.trim()) set.add(c.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [leads]);

  const designations = useMemo(() => {
    const set = new Set<string>();
    leads.forEach(l => {
      if (l.designation?.trim()) set.add(l.designation.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [leads]);

  const hasActiveFilters =
    q !== '' ||
    owner !== 'all' ||
    companyFilter !== 'all' ||
    designationFilter !== 'all' ||
    brandFilter !== 'all' ||
    source !== 'all' ||
    status !== 'all' ||
    stage !== null ||
    pendingOnly ||
    attendedOnly;

  const handleResetFilters = () => {
    setQ('');
    setOwner('all');
    setCompanyFilter('all');
    setDesignationFilter('all');
    setBrandFilter('all');
    setSource('all');
    setStatus('all');
    setStage(null);
    setPendingOnly(false);
    setAttendedOnly(false);
  };

  const handleStatusChange = (nextStatus: string) => {
    setStatus(nextStatus);
    if (nextStatus !== 'all' && stage && deriveStageFromStatus(nextStatus) !== stage) {
      setStage(null);
    }
  };

  const handleStageChange = (nextStage: string | null) => {
    setStage(nextStage);
    if (nextStage && status !== 'all' && deriveStageFromStatus(status) !== nextStage) {
      setStatus('all');
    }
  };

  // Leads scoped by owner filter:
  // - Admins and Managers see all leads or filter by owner
  // - Sales members see their own leads + leads of allowed_member_ids + leads of allowed_companies
  const scoped = useMemo(() => {
    if (canManage) {
      return leads.filter(l => owner === 'all' || l.owner_id === owner);
    }
    const myAllowed = new Set([me.id, ...(me.allowed_member_ids || [])]);
    const myAllowedCompanies = new Set((me.allowed_companies || []).map(c => c.trim().toLowerCase()).filter(Boolean));
    const accessible = leads.filter(l => {
      const comp = (l.company || '').trim().toLowerCase();
      return myAllowed.has(l.owner_id) || (comp && myAllowedCompanies.has(comp));
    });
    if (owner === 'all') return accessible;
    return accessible.filter(l => l.owner_id === owner);
  }, [leads, owner, canManage, me.id, me.allowed_member_ids, me.allowed_companies]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return scoped.filter(l => {
      if (attendedOnly && !isAttendedLead(l)) return false;
      const lCompany = displayCompany(l);
      const lDesignation = l.designation?.trim() || '';
      return (
        (!stage || normalizeStageValue(l.lead_stage) === stage) &&
        (brandFilter === 'all' || l.brand === brandFilter) &&
        (companyFilter === 'all' || lCompany.toLowerCase() === companyFilter.toLowerCase()) &&
        (designationFilter === 'all' || lDesignation.toLowerCase() === designationFilter.toLowerCase()) &&
        (source === 'all' || l.lead_source === source) &&
        (status === 'all' || normalizeStatusValue(l.lead_status) === status) &&
        (!pendingOnly || isPendingFollowup(l)) &&
        (!needle || [
          l.first_name,
          l.last_name,
          l.designation,
          l.mobile_phone,
          l.corporate_phone,
          l.contact_no,
          l.email,
          l.linkedin_url,
          l.website_url,
          lCompany,
          l.brand,
          nameOf(l.owner_id),
          l.comments,
          l.followup2_comments
        ].filter(Boolean).join(' ').toLowerCase().includes(needle))
      );
    });
  }, [scoped, stage, brandFilter, companyFilter, designationFilter, source, status, pendingOnly, attendedOnly, q, people, me]);

  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedFiltered = useMemo(() => {
    if (pageSize === 0) return filtered;
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  const attendedCount = scoped.filter(isAttendedLead).length;
  const pendingCount = scoped.filter(isPendingFollowup).length;
  const inProgressCount = scoped.filter(l => ['Qualified', 'Opportunity', 'Pilot/POC', 'Proposal', 'Value Negotiation'].includes(normalizeStageValue(l.lead_stage))).length;
  const wonCount = scoped.filter(l => ['Closed Won', 'Client'].includes(normalizeStageValue(l.lead_stage))).length;
  const activeCount = scoped.filter(l => !['Closed Lost'].includes(normalizeStageValue(l.lead_stage)) && !['Junk Lead', 'Postponed'].includes(normalizeStatusValue(l.lead_status))).length;
  const winRate = scoped.length ? Math.round((wonCount / scoped.length) * 100) : 0;
  const sources = [...new Set([...SOURCES, ...leads.map(l => l.lead_source)])];

  const openLead = (lead: Lead | null) => setEditor({ open: true, lead });

  const hasSharedScope = Boolean((me.allowed_member_ids && me.allowed_member_ids.length > 0) || (me.allowed_companies && me.allowed_companies.length > 0));
  const title = canManage
    ? (owner === 'all' ? 'Whole team pipeline' : `${nameOf(owner)}\u2019s pipeline`)
    : (hasSharedScope
        ? (owner === 'all' ? 'Shared team pipeline' : (owner === me.id ? 'My pipeline' : `${nameOf(owner)}\u2019s pipeline`))
        : 'My pipeline');

  return (
    <>
      <div className="metric-cards">
        <div className="mcard mcard-pink">
          <div className="mcard-top">
            <span className="mcard-tag">PIPELINE STATUS</span>
            <span className="mcard-badge">Total Pipeline</span>
          </div>
          <div className="mcard-val">{scoped.length}</div>
          <div className="mcard-sub">{activeCount} Active Leads</div>
        </div>
        <div className="mcard mcard-purple">
          <div className="mcard-top">
            <span className="mcard-tag">IN PROGRESS</span>
            <span className="mcard-badge">Active Stages</span>
          </div>
          <div className="mcard-val">{inProgressCount}</div>
          <div className="mcard-sub">Meeting & Proposals</div>
        </div>
        <div className="mcard mcard-blue">
          <div className="mcard-top">
            <span className="mcard-tag">CLOSED WON</span>
            <span className="mcard-badge">Conversion</span>
          </div>
          <div className="mcard-val">{wonCount}</div>
          <div className="mcard-sub">{winRate}% Win Rate</div>
        </div>
        <div className="mcard mcard-orange">
          <div className="mcard-top">
            <span className="mcard-tag">FOLLOW-UPS PENDING</span>
            <span className="mcard-badge">Action Required</span>
          </div>
          <div className="mcard-val">{pendingCount}</div>
          <div className="mcard-sub">Follow-up Due</div>
        </div>
      </div>

      <div className="strip-head">
        <h2>{title} <span className="count">({scoped.length})</span></h2>
        <span className="hint">
          {view === 'grid' ? 'Click any card to view or edit lead details'
            : stage ? <>Showing {stage} only. <button className="linkish" onClick={() => setStage(null)}>Show all stages</button></>
            : 'Tap a stage to filter the list'}
        </span>
      </div>

      <div className={`strip ${stage && view === 'table' ? 'filtered' : ''}`}>
        {STAGES.map(s => {
          const n = scoped.filter(l => normalizeStageValue(l.lead_stage) === s.key).length;
          return (
            <button key={s.key} className={`seg ${stage === s.key ? 'on' : ''}`}
              style={{ background: s.color, flexGrow: Math.max(n, 0.6) }}
              aria-label={`${s.key}: ${n} leads`} aria-pressed={stage === s.key}
              onClick={() => { handleStageChange(stage === s.key ? null : s.key); }}>
              <b>{n}</b><span>{s.key}</span>
            </button>
          );
        })}
      </div>

      <div className="toolbar">
        <div className="seg-toggle" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view === 'table'} className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>List</button>
          <button role="tab" aria-selected={view === 'grid'} className={view === 'grid' ? 'on' : ''} onClick={() => setView('grid')}>Grid</button>
        </div>
        <input
          type="search"
          placeholder="Search name, designation, contact, email, company…"
          value={q}
          onChange={e => setQ(e.target.value)}
          aria-label="Search leads"
          style={{ minWidth: 220 }}
        />
        <select value={companyFilter} onChange={e => setCompanyFilter(e.target.value)} aria-label="Filter by company">
          <option value="all">All companies ({companies.length})</option>
          {companies.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={designationFilter} onChange={e => setDesignationFilter(e.target.value)} aria-label="Filter by designation">
          <option value="all">All designations ({designations.length})</option>
          {designations.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
        {(canManage || hasSharedScope) && (
          <select value={owner} onChange={e => setOwner(e.target.value)} aria-label="Filter by owner">
            <option value="all">{canManage ? 'All members' : 'All accessible leads'}</option>
            {!canManage && <option value={me.id}>My leads only</option>}
            {canManage ? (
              members.map(m => <option key={m.id} value={m.id}>{nameOf(m.id)}</option>)
            ) : (
              (me.allowed_member_ids || []).map(id => <option key={id} value={id}>{nameOf(id)}&apos;s leads</option>)
            )}
          </select>
        )}
        <select value={brandFilter} onChange={e => setBrandFilter(e.target.value)} aria-label="Filter by brand">
          <option value="all">All brands</option>
          {BRANDS.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <select value={source} onChange={e => setSource(e.target.value)} aria-label="Filter by source">
          <option value="all">All sources</option>
          {sources.map(s => <option key={s}>{s}</option>)}
        </select>
        <select value={status} onChange={e => handleStatusChange(e.target.value)} aria-label="Filter by status">
          <option value="all">All statuses</option>
          {STATUSES.map(s => <option key={s}>{s}</option>)}
        </select>
        <select
          value={stage ?? 'all'}
          onChange={e => handleStageChange(e.target.value === 'all' ? null : e.target.value)}
          aria-label="Filter by lead stage"
        >
          <option value="all">All stages</option>
          {STAGES.map(s => <option key={s.key} value={s.key}>{s.key}</option>)}
        </select>
        <button
          className={`btn ${pendingOnly ? 'on-danger' : ''}`}
          onClick={() => setPendingOnly(v => !v)}
          aria-pressed={pendingOnly}
          style={pendingOnly ? { background: '#EA580C', color: '#FFFFFF', borderColor: '#C2410C', fontWeight: 700 } : {}}
        >
          Pending follow-ups ({pendingCount})
        </button>
        <button
          type="button"
          className="btn"
          style={attendedOnly ? { background: '#2563EB', color: '#FFFFFF', borderColor: '#1D4ED8', fontWeight: 700 } : {}}
          onClick={() => setAttendedOnly(v => !v)}
          aria-pressed={attendedOnly}
          title="Filter only leads attended by member or admin"
        >
          Attended only ({attendedCount})
        </button>
        {hasActiveFilters && (
          <button
            type="button"
            className="btn ghost"
            onClick={handleResetFilters}
            style={{ color: '#E11D48', fontWeight: 700 }}
            title="Reset all filters"
          >
            ✕ Reset
          </button>
        )}
        {isAdmin && (
          <button
            className="btn"
            style={attendedOnly ? { background: '#0F172A', color: '#FFFFFF', fontWeight: 700 } : {}}
            onClick={() => downloadLeadsCsv(filtered, people.length ? people : [me], `${owner === 'all' ? 'leads' : nameOf(owner).toLowerCase().replace(/\s+/g, '-')}-${attendedOnly ? 'attended-' : ''}${today()}.csv`)}
            title={attendedOnly ? `Download only the ${filtered.length} attended leads as CSV` : 'Export all filtered leads as CSV'}
          >
            {attendedOnly ? `Download Attended (${filtered.length})` : 'Export CSV'}
          </button>
        )}
        {canManage && <button className="btn" onClick={() => setImportOpen(true)}>📥 Import Excel / CSV</button>}
        {canManage && (
          <button
            type="button"
            className="btn"
            style={{ background: '#EFF6FF', color: '#1D4ED8', borderColor: '#BFDBFE', fontWeight: 600 }}
            onClick={() => {
              const firstTarget = members.find(m => m.role === 'member') || members[0];
              setTransferTargetOwner(firstTarget?.id || me.id);
              setTransferCompanies(companyFilter !== 'all' ? [companyFilter] : []);
              setTransferCompanySearch('');
              setTransferFromOwner('all');
              setCompanyTransferOpen(true);
            }}
            title="Transfer all leads of selected companies to a team member"
          >
            🏢 Transfer by Company
          </button>
        )}
        {isAdmin && (
          <button
            type="button"
            className="btn"
            style={{
              background: '#FEE2E2',
              color: '#991B1B',
              borderColor: '#FCA5A5',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontWeight: 600
            }}
            onClick={() => setClearModalOpen(true)}
            title="Admin action: Permanently delete all leads"
          >
            🗑️ Clear All Leads
          </button>
        )}
        <button className="btn primary" onClick={() => openLead(null)}>+ Add lead</button>
      </div>

      {error && <div className="alert" role="alert">Could not load leads: {error} <button className="linkish" onClick={() => reload()}>Try again</button></div>}

      {attendedOnly && (
        <div className="alert" role="status" style={{ background: '#EFF6FF', color: '#1E40AF', borderColor: '#BFDBFE', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderRadius: 12, marginBottom: 14 }}>
          <span>
            Showing only <b>{filtered.length}</b> leads attended by {owner === 'all' ? 'team' : nameOf(owner)}. Uncontacted (New) leads are hidden.
          </span>
          <button
            type="button"
            className="linkish"
            style={{ color: '#2563EB', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}
            onClick={() => setAttendedOnly(false)}
          >
            Show all {scoped.length} leads
          </button>
        </div>
      )}

      {loading ? (
        <div className="table-wrap"><div className="empty">Loading leads…</div></div>
      ) : filtered.length === 0 ? (
        <div className="table-wrap"><div className="empty">
          {scoped.length ? 'No leads match these filters. Clear the search or pick another stage.' : 'No leads yet. Add your first lead to start the pipeline.'}
          <br /><button className="btn primary" onClick={() => openLead(null)}>+ Add lead</button>
        </div></div>
      ) : (
        <>
          {/* Admin & Manager Multi-Select Bulk Action Bar */}
          {canManage && selectedLeadIds.size > 0 && (
            <div style={{
              background: '#F8FAFC',
              border: '1.5px solid #CBD5E1',
              borderRadius: 12,
              padding: '12px 18px',
              marginBottom: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
              boxShadow: '0 4px 6px -1px rgba(15, 23, 42, 0.06)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 20 }}>✅</span>
                <div>
                  <div style={{ fontWeight: 800, color: '#0F172A', fontSize: 14 }}>
                    {selectedLeadIds.size} {selectedLeadIds.size === 1 ? 'lead' : 'leads'} selected
                  </div>
                  <div style={{ fontSize: 11, color: '#64748B' }}>
                    {isAdmin
                      ? 'Transfer selected leads to a team member or delete them together.'
                      : 'Transfer selected leads to a team member.'}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <select
                  value={bulkTargetOwnerId}
                  onChange={e => setBulkTargetOwnerId(e.target.value)}
                  disabled={transferring}
                  aria-label="Select member to transfer selected leads"
                  style={{
                    padding: '7px 10px',
                    borderRadius: 8,
                    border: '1px solid #CBD5E1',
                    fontSize: 12,
                    background: '#FFFFFF',
                    color: '#0F172A'
                  }}
                >
                  <option value="">Select member to transfer…</option>
                  {members.map(m => (
                    <option key={m.id} value={m.id}>{nameOf(m.id)}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn primary"
                  disabled={!bulkTargetOwnerId || transferring}
                  style={{ fontSize: 12, padding: '8px 14px', fontWeight: 700 }}
                  onClick={() => handleBulkTransferIds(Array.from(selectedLeadIds), bulkTargetOwnerId, `${selectedLeadIds.size} selected`)}
                >
                  {transferring ? 'Transferring…' : `👤 Transfer (${selectedLeadIds.size})`}
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ background: '#FFFFFF', borderColor: '#CBD5E1', fontSize: 12, fontWeight: 600 }}
                  onClick={() => setSelectedLeadIds(new Set())}
                >
                  Deselect All
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="btn danger"
                    disabled={transferring}
                    style={{
                      background: '#DC2626',
                      color: '#FFFFFF',
                      fontWeight: 800,
                      fontSize: 12,
                      padding: '8px 16px',
                      borderRadius: 8,
                      border: 'none',
                      cursor: 'pointer'
                    }}
                    onClick={handleBulkDelete}
                  >
                    🗑️ Delete ({selectedLeadIds.size})
                  </button>
                )}
              </div>
            </div>
          )}

          {view === 'table' ? (
            <>
              <div className="table-wrap leads">
              <table>
                <thead><tr>
                  {canManage && (
                    <th style={{ width: 38, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={pagedFiltered.length > 0 && pagedFiltered.every(l => selectedLeadIds.has(l.id))}
                        onChange={e => {
                          setSelectedLeadIds(prev => {
                            const next = new Set(prev);
                            if (e.target.checked) {
                              pagedFiltered.forEach(l => next.add(l.id));
                            } else {
                              pagedFiltered.forEach(l => next.delete(l.id));
                            }
                            return next;
                          });
                        }}
                        aria-label="Select/Deselect visible page leads"
                        title="Select / Deselect leads on this page"
                        style={{ cursor: 'pointer', transform: 'scale(1.15)' }}
                      />
                    </th>
                  )}
                  <th>First Name</th><th>Last Name</th><th>Designation</th><th>Mobile Phone</th><th>Corporate Phone</th>
                  <th>Email</th><th>Company</th><th>Links</th><th>Brand</th><th>Ownership</th><th>Lead Date</th><th>Lead Source</th><th>Lead Stage</th>
                  <th>Date of Connect</th><th>Comments</th><th>Follow-up 2 Date</th><th>Comments</th><th>Lead Status</th>
                  {isAdmin && <th style={{ textAlign: 'center', width: 70 }}>Action</th>}
                </tr></thead>
                <tbody>
                  {pagedFiltered.map(l => (
                    <tr key={l.id} tabIndex={0} onClick={() => openLead(l)} onKeyDown={e => { if (e.key === 'Enter') openLead(l); }} style={selectedLeadIds.has(l.id) ? { background: '#FEF2F2' } : {}}>
                      {canManage && (
                        <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedLeadIds.has(l.id)}
                            onChange={e => {
                              e.stopPropagation();
                              setSelectedLeadIds(prev => {
                                const next = new Set(prev);
                                if (next.has(l.id)) next.delete(l.id);
                                else next.add(l.id);
                                return next;
                              });
                            }}
                            aria-label={`Select lead ${l.email}`}
                            style={{ cursor: 'pointer', transform: 'scale(1.15)' }}
                          />
                        </td>
                      )}
                    <td>{l.first_name || '—'}</td>
                    <td>{l.last_name || '—'}</td>
                    <td>{l.designation ? <span className="role-tag" style={{ background: '#F1F5F9', color: '#334155', fontSize: 11, padding: '2px 8px', borderRadius: 6, fontWeight: 600 }}>{l.designation}</span> : '—'}</td>
                    <td>{l.mobile_phone && isValidContactNo(l.mobile_phone) ? <a href={`tel:${l.mobile_phone}`} onClick={e => e.stopPropagation()} style={{ color: '#2563EB', textDecoration: 'none', fontWeight: 600 }}>{l.mobile_phone}</a> : '—'}</td>
                    <td>{l.corporate_phone && isValidContactNo(l.corporate_phone) ? <a href={`tel:${l.corporate_phone}`} onClick={e => e.stopPropagation()} style={{ color: '#0F766E', textDecoration: 'none', fontWeight: 600 }}>{l.corporate_phone}</a> : '—'}</td>
                    <td><OutlookEmailCell email={l.email} /></td>
                    <td><strong>{displayCompany(l)}</strong></td>
                    <td><LeadProfileIcons l={l} /></td>
                    <td><strong>{l.brand}</strong></td>
                    <td>
                      {canManage ? (
                        <select
                          value={l.owner_id}
                          onClick={e => e.stopPropagation()}
                          onChange={async (e) => {
                            e.stopPropagation();
                            const newOwnerId = e.target.value;
                            if (newOwnerId === l.owner_id) return;
                            const newName = nameOf(newOwnerId);
                            let errMessage = '';
                            if (!isAdmin && canManage) {
                              const res = await fetch('/api/member-leads', {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ id: l.id, patch: { owner_id: newOwnerId } })
                              });
                              const resJson = await res.json();
                              if (!res.ok) errMessage = resJson?.error || 'Could not reallocate lead';
                            } else {
                              const { error } = await supabase.from('leads').update({ owner_id: newOwnerId }).eq('id', l.id);
                              if (error) errMessage = error.message;
                            }
                            if (errMessage) {
                              toast.show(`Could not reallocate lead: ${errMessage}`);
                            } else {
                              toast.show(`Lead allotted to ${newName}`);
                              reload();
                            }
                          }}
                          className="owner-select"
                          title="Change lead ownership"
                        >
                          {people.filter(p => p.active || p.id === l.owner_id).map(m => (
                            <option key={m.id} value={m.id}>{nameOf(m.id)}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="owner"><span className="avatar">{initials(nameOf(l.owner_id))}</span>{nameOf(l.owner_id)}</span>
                      )}
                    </td>
                    <td>{fmtDate(l.lead_date)}</td>
                    <td>{l.lead_source}</td>
                    <td><StagePill stage={l.lead_stage} /></td>
                    <td>
                      {fmtDate(l.connect_date)}
                      {l.connect_medium && (
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: '#475569', marginTop: 2 }}>
                          {l.connect_medium}
                        </div>
                      )}
                    </td>
                    <td className="cm"><div title={l.comments ?? ''}>{l.comments || '—'}</div></td>
                    <td>
                      <FollowUp l={l} />
                      {(l.followup2_medium || (l.extra_followups && l.extra_followups.length > 0)) && (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                          {l.followup2_medium && (
                            <span style={{ fontSize: 10.5, fontWeight: 700, color: '#475569' }}>
                              {l.followup2_medium}
                            </span>
                          )}
                          {l.extra_followups && l.extra_followups.length > 0 && (
                            <span
                              title={l.extra_followups
                                .map((ef, idx) => `Follow-up ${idx + 3}: ${ef.date ? fmtDate(ef.date) : 'No date'}${ef.medium ? ` (${ef.medium})` : ''}${ef.comments?.trim() ? ` — ${ef.comments.trim()}` : ' — Pending notes'}`)
                                .join('\n')}
                              style={{ fontSize: 10, fontWeight: 700, background: '#EFF6FF', color: '#1D4ED8', padding: '1px 6px', borderRadius: 999, cursor: 'help' }}
                            >
                              +{l.extra_followups.length} more
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="cm"><div title={l.followup2_comments ?? ''}>{l.followup2_comments || '—'}</div></td>
                    <td><StatusPill status={l.lead_status} /></td>
                    {isAdmin && (
                      <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{
                            color: '#DC2626',
                            background: '#FEF2F2',
                            border: '1px solid #FECACA',
                            padding: '3px 8px',
                            borderRadius: 6,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 3
                          }}
                          title={`Delete lead: ${l.email}`}
                          onClick={async (e) => {
                            e.stopPropagation();
                            const leadName = [l.first_name, l.last_name].filter(Boolean).join(' ') || l.company || l.email;
                            if (!confirm(`Are you sure you want to delete lead: "${leadName}" (${l.email})?\n\nThis will permanently remove this lead from CRM.`)) {
                              return;
                            }
                            try {
                              const { error } = await supabase.from('leads').delete().eq('id', l.id);
                              if (error) {
                                toast.show(`Could not delete lead: ${error.message}`);
                              } else {
                                if (typeof window !== 'undefined') {
                                  try {
                                    const raw = localStorage.getItem('sales_lead_metadata_cache_v1');
                                    if (raw) {
                                      const cache = JSON.parse(raw);
                                      delete cache[l.id];
                                      if (l.email) delete cache[l.email.toLowerCase()];
                                      localStorage.setItem('sales_lead_metadata_cache_v1', JSON.stringify(cache));
                                    }
                                  } catch {}
                                }
                                toast.show(`Lead "${leadName}" deleted successfully.`);
                                reload();
                              }
                            } catch (err: any) {
                              toast.show(`Error deleting lead: ${err.message}`);
                            }
                          }}
                        >
                          🗑️ Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="cards">
            {pagedFiltered.map(l => (
              <button key={l.id} className="card" onClick={() => openLead(l)}>
                <div className="card-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {canManage && (
                      <span onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedLeadIds.has(l.id)}
                          onChange={e => {
                            e.stopPropagation();
                            setSelectedLeadIds(prev => {
                              const next = new Set(prev);
                              if (next.has(l.id)) next.delete(l.id);
                              else next.add(l.id);
                              return next;
                            });
                          }}
                          style={{ cursor: 'pointer', transform: 'scale(1.15)' }}
                        />
                      </span>
                    )}
                    <div><h3>{displayCompany(l)}</h3><div className="em"><OutlookEmailCell email={l.email} /> ({l.brand})</div></div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <StatusPill status={l.lead_status} />
                    {isAdmin && (
                      <span
                        role="button"
                        style={{
                          color: '#DC2626',
                          background: '#FEF2F2',
                          border: '1px solid #FECACA',
                          padding: '2px 6px',
                          borderRadius: 6,
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                        title={`Delete lead: ${l.email}`}
                        onClick={async (e) => {
                          e.stopPropagation();
                          const leadName = [l.first_name, l.last_name].filter(Boolean).join(' ') || l.company || l.email;
                          if (!confirm(`Delete lead "${leadName}" (${l.email})?`)) return;
                          const { error } = await supabase.from('leads').delete().eq('id', l.id);
                          if (error) {
                            toast.show(`Could not delete: ${error.message}`);
                          } else {
                            toast.show(`Lead "${leadName}" deleted.`);
                            reload();
                          }
                        }}
                      >
                        🗑️
                      </span>
                    )}
                  </div>
                </div>
                <dl>
                  <dt>Stage</dt><dd><StagePill stage={l.lead_stage} /></dd>
                  <dt>Owner</dt><dd>{nameOf(l.owner_id)}</dd>
                  <dt>Source</dt><dd>{l.lead_source}</dd>
                  <dt>Lead date</dt><dd>{fmtDate(l.lead_date)}</dd>
                  <dt>Follow-up 2</dt><dd><FollowUp l={l} /></dd>
                  {(l.linkedin_url || l.website_url) && (
                    <><dt>Links</dt><dd><LeadProfileIcons l={l} hideEmpty /></dd></>
                  )}
                </dl>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="lead-grid">
          {pagedFiltered.map(l => (
            <div key={l.id} className="grid-card" tabIndex={0} onClick={() => openLead(l)} onKeyDown={e => { if (e.key === 'Enter') openLead(l); }}>
              <div className="gc-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {canManage && (
                    <span onClick={e => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedLeadIds.has(l.id)}
                        onChange={e => {
                          e.stopPropagation();
                          setSelectedLeadIds(prev => {
                            const next = new Set(prev);
                            if (next.has(l.id)) next.delete(l.id);
                            else next.add(l.id);
                            return next;
                          });
                        }}
                        style={{ cursor: 'pointer', transform: 'scale(1.15)' }}
                      />
                    </span>
                  )}
                  <div>
                    <h3 className="gc-company">{displayCompany(l)}</h3>
                    <span className="gc-brand-tag">{l.brand}</span>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <StatusPill status={l.lead_status} />
                  {isAdmin && (
                    <button
                      type="button"
                      style={{
                        color: '#DC2626',
                        background: '#FEF2F2',
                        border: '1px solid #FECACA',
                        padding: '2px 6px',
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                      title={`Delete lead: ${l.email}`}
                      onClick={async (e) => {
                        e.stopPropagation();
                        const leadName = [l.first_name, l.last_name].filter(Boolean).join(' ') || l.company || l.email;
                        if (!confirm(`Delete lead "${leadName}" (${l.email})?`)) return;
                        const { error } = await supabase.from('leads').delete().eq('id', l.id);
                        if (error) {
                          toast.show(`Could not delete: ${error.message}`);
                        } else {
                          toast.show(`Lead "${leadName}" deleted.`);
                          reload();
                        }
                      }}
                    >
                      🗑️
                    </button>
                  )}
                </div>
              </div>
              <div className="gc-email">
                {[l.first_name, l.last_name].filter(Boolean).join(' ') ? (
                  <span style={{ fontWeight: 700, color: '#0F172A' }}>{[l.first_name, l.last_name].filter(Boolean).join(' ')} · </span>
                ) : null}
                <OutlookEmailCell email={l.email} />
              </div>
              <div className="gc-body">
                {l.designation && <div className="gc-row"><span className="gc-label">Role:</span> <span>{l.designation}</span></div>}
                {l.mobile_phone && isValidContactNo(l.mobile_phone) && <div className="gc-row"><span className="gc-label">Mobile:</span> <a href={`tel:${l.mobile_phone}`} onClick={e => e.stopPropagation()} style={{ color: '#2563EB', textDecoration: 'none' }}>{l.mobile_phone}</a></div>}
                {l.corporate_phone && isValidContactNo(l.corporate_phone) && <div className="gc-row"><span className="gc-label">Corporate:</span> <a href={`tel:${l.corporate_phone}`} onClick={e => e.stopPropagation()} style={{ color: '#0F766E', textDecoration: 'none' }}>{l.corporate_phone}</a></div>}
                {(l.linkedin_url || l.website_url) && <div className="gc-row"><span className="gc-label">Links:</span> <LeadProfileIcons l={l} hideEmpty /></div>}
                <div className="gc-row"><span className="gc-label">Stage:</span> <StagePill stage={l.lead_stage} /></div>
                <div className="gc-row"><span className="gc-label">Ownership:</span> <span className="owner"><span className="avatar">{initials(nameOf(l.owner_id))}</span>{nameOf(l.owner_id)}</span></div>
                <div className="gc-row"><span className="gc-label">Lead Date:</span> <span>{fmtDate(l.lead_date)}</span></div>
                <div className="gc-row"><span className="gc-label">Source:</span> <span>{l.lead_source}</span></div>
                {(l.followup2_date || (l.extra_followups && l.extra_followups.some(ef => ef.date))) && (
                  <div className="gc-row"><span className="gc-label">Follow-up:</span> <FollowUp l={l} /></div>
                )}
                {l.comments && <div className="gc-comments" title={l.comments}>💬 {l.comments}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginTop: 14,
          padding: '10px 14px',
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: 12
        }}
      >
        <div style={{ fontSize: 13, color: '#475569', fontWeight: 600 }}>
          {filtered.length === 0 ? (
            <>Showing <strong>0</strong> of <strong>0</strong> leads</>
          ) : (
            <>
              Showing{' '}
              <strong>
                {pageSize === 0 ? 1 : (safePage - 1) * pageSize + 1}–{pageSize === 0 ? filtered.length : Math.min(safePage * pageSize, filtered.length)}
              </strong>{' '}
              of <strong>{filtered.length}</strong> leads
            </>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: '#64748B', fontWeight: 600 }}>
            Per page
            <select
              value={pageSize}
              onChange={e => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              aria-label="Rows per page"
              style={{ padding: '5px 8px', borderRadius: 8, fontSize: 12.5 }}
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
              <option value={0}>All</option>
            </select>
          </label>
          {pageSize > 0 && totalPages > 1 && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn"
                style={{ padding: '5px 10px', fontSize: 12.5 }}
                disabled={safePage <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
              >
                ← Prev
              </button>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0F172A', padding: '0 4px' }}>
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                className="btn"
                style={{ padding: '5px 10px', fontSize: 12.5 }}
                disabled={safePage >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              >
                Next →
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  )}

      <LeadEditor
        open={editor.open}
        lead={editor.lead}
        me={me}
        people={people.length ? people : [me]}
        isAdmin={isAdmin}
        isManager={Boolean(isManager) || me.role === 'manager'}
        companies={companies}
        onClose={() => setEditor(e => ({ ...e, open: false }))}
        onSaved={msg => { toast.show(msg); reload(); }}
      />
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        me={me}
        people={people}
        reload={reload}
        leads={leads}
      />

      {companyTransferOpen && canManage && (() => {
        const companyStats = new Map<string, Lead[]>();
        leads.forEach(l => {
          const c = displayCompany(l);
          if (c === '—') return;
          if (!companyStats.has(c)) companyStats.set(c, []);
          companyStats.get(c)!.push(l);
        });
        const sortedCompanies = Array.from(companyStats.entries())
          .map(([name, list]) => ({ name, list }))
          .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name))
          .filter(c => !transferCompanySearch.trim() || c.name.toLowerCase().includes(transferCompanySearch.trim().toLowerCase()));

        const selectedSet = new Set(transferCompanies.map(c => c.toLowerCase()));
        const matchingLeadsToTransfer = leads.filter(l => {
          const c = displayCompany(l);
          if (c === '—' || !selectedSet.has(c.toLowerCase())) return false;
          if (transferFromOwner !== 'all' && l.owner_id !== transferFromOwner) return false;
          return l.owner_id !== transferTargetOwner;
        });

        return (
          <>
            <div className="scrim open" onClick={() => !transferring && setCompanyTransferOpen(false)} />
            <div
              className="dialog open"
              style={{
                position: 'fixed',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                zIndex: 1000,
                background: '#FFFFFF',
                borderRadius: 16,
                boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)',
                width: 'min(560px, 94vw)',
                padding: 24,
                border: '1px solid #CBD5E1'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 12 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#0F172A' }}>
                    🏢 Bulk Transfer Leads by Company
                  </h3>
                  <p style={{ margin: '4px 0 0 0', fontSize: 12, color: '#64748B' }}>
                    Select one or more companies and assign all their leads to a team member in one click.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={transferring}
                  onClick={() => setCompanyTransferOpen(false)}
                  style={{ padding: '4px 8px' }}
                >
                  ✕
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 4 }}>
                    Transfer To Member:
                  </label>
                  <select
                    value={transferTargetOwner}
                    onChange={e => setTransferTargetOwner(e.target.value)}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13, background: '#FFFFFF' }}
                  >
                    {members.map(m => (
                      <option key={m.id} value={m.id}>{nameOf(m.id)} ({m.role === 'admin' ? 'Admin' : m.role === 'super_admin' ? 'Super Admin' : m.role === 'manager' ? 'Manager' : 'Sales'})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 4 }}>
                    Current Owner Filter:
                  </label>
                  <select
                    value={transferFromOwner}
                    onChange={e => setTransferFromOwner(e.target.value)}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13, background: '#FFFFFF' }}
                  >
                    <option value="all">All current owners</option>
                    {members.map(m => (
                      <option key={m.id} value={m.id}>Only {nameOf(m.id)}&apos;s leads</option>
                    ))}
                  </select>
                </div>
              </div>

              <input
                type="search"
                placeholder="Search company…"
                value={transferCompanySearch}
                onChange={e => setTransferCompanySearch(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', marginBottom: 10, fontSize: 13 }}
              />

              <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: 10, padding: 10, marginBottom: 14 }}>
                {sortedCompanies.length === 0 ? (
                  <div className="empty" style={{ padding: 16 }}>No companies match your search.</div>
                ) : sortedCompanies.map(c => {
                  const isChecked = selectedSet.has(c.name.toLowerCase());
                  const eligibleCount = c.list.filter(l => (transferFromOwner === 'all' || l.owner_id === transferFromOwner) && l.owner_id !== transferTargetOwner).length;
                  const ownerNames = Array.from(new Set(c.list.map(l => nameOf(l.owner_id)))).slice(0, 2).join(', ');
                  return (
                    <label
                      key={c.name}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: isChecked ? '#EFF6FF' : 'transparent',
                        cursor: 'pointer',
                        borderBottom: '1px solid #F1F5F9',
                        gap: 8
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={e => {
                            if (e.target.checked) {
                              setTransferCompanies(prev => Array.from(new Set([...prev, c.name])));
                            } else {
                              setTransferCompanies(prev => prev.filter(x => x.toLowerCase() !== c.name.toLowerCase()));
                            }
                          }}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: isChecked ? 700 : 600, color: '#0F172A' }}>{c.name}</div>
                          <div style={{ fontSize: 11, color: '#64748B' }}>Currently with: {ownerNames}</div>
                        </div>
                      </div>
                      <span style={{ fontSize: 12, color: '#1D4ED8', fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {eligibleCount} / {c.list.length} leads
                      </span>
                    </label>
                  );
                })}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                  {transferCompanies.length} {transferCompanies.length === 1 ? 'company' : 'companies'} selected • <strong>{matchingLeadsToTransfer.length}</strong> leads will transfer
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn"
                    disabled={transferring}
                    onClick={() => setCompanyTransferOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={transferring || matchingLeadsToTransfer.length === 0 || !transferTargetOwner}
                    onClick={() =>
                      handleBulkTransferIds(
                        matchingLeadsToTransfer.map(l => l.id),
                        transferTargetOwner,
                        `${transferCompanies.slice(0, 2).join(', ')}${transferCompanies.length > 2 ? ` +${transferCompanies.length - 2}` : ''}`
                      )
                    }
                  >
                    {transferring ? 'Transferring…' : `🏢 Transfer ${matchingLeadsToTransfer.length} Leads`}
                  </button>
                </div>
              </div>
            </div>
          </>
        );
      })()}

      {clearModalOpen && (
        <>
          <div className="scrim open" onClick={() => !clearing && setClearModalOpen(false)} />
          <div
            className="dialog open"
            style={{
              position: 'fixed',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              zIndex: 1000,
              background: '#FFFFFF',
              borderRadius: 16,
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 10px 10px -5px rgba(0, 0, 0, 0.1)',
              width: 'min(460px, 92vw)',
              padding: 24,
              border: '1px solid #FECACA'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, marginBottom: 16 }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  background: '#FEE2E2',
                  color: '#DC2626',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 22,
                  flexShrink: 0
                }}
              >
                ⚠️
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#991B1B' }}>
                  Clear All Leads Data?
                </h3>
                <p style={{ margin: '4px 0 0 0', fontSize: 13, color: '#6B7280' }}>
                  Admin confirmation required
                </p>
              </div>
              <button
                type="button"
                className="btn ghost"
                disabled={clearing}
                onClick={() => setClearModalOpen(false)}
                style={{ padding: '4px 8px', fontSize: 16 }}
              >
                ✕
              </button>
            </div>

            <div
              style={{
                background: '#FFF5F5',
                border: '1px solid #FED7D7',
                borderRadius: 10,
                padding: '12px 14px',
                fontSize: 13,
                color: '#742A2A',
                lineHeight: 1.5,
                marginBottom: 20
              }}
            >
              This action will <strong>permanently delete all {leads.length} leads</strong> from the database across all team members and brands. This cannot be undone.
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn"
                disabled={clearing}
                onClick={() => setClearModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                disabled={clearing}
                style={{
                  background: '#DC2626',
                  color: '#FFFFFF',
                  borderColor: '#DC2626',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6
                }}
                onClick={handleClearAllLeads}
              >
                {clearing ? 'Clearing…' : '🗑️ Yes, Clear All Leads'}
              </button>
            </div>
          </div>
        </>
      )}
      {toast.node}
    </>
  );
}
