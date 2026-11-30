'use client';
import { useMemo, useState, type DragEvent } from 'react';
import { createClient } from '@/lib/supabase/client';
import { BRANDS, SOURCES, STAGES, STATUSES } from '@/lib/constants';
import { downloadLeadsCsv, displayCompany, fmtDate, formatMemberName, initials, isAttendedLead, isPendingFollowup, isOverdue, normalizeStageValue, normalizeStatusValue, stageColor, today } from '@/lib/format';
import { isValidContactNo, cleanPhoneForWhatsApp } from '@/lib/metaHelper';
import type { Lead, Profile } from '@/lib/types';
import LeadEditor from './LeadEditor';
import ImportModal from './ImportModal';
import { useToast } from './Toast';

interface Props {
  leads: Lead[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  me: Profile;
  people: Profile[];
  isAdmin: boolean;
  initialOwner?: string;
  initialAttendedOnly?: boolean;
  initialStatus?: string;
}

function StagePill({ stage }: { stage: string }) {
  const norm = normalizeStageValue(stage);
  return <span className="pill"><span className="dot" style={{ background: stageColor(norm) }} />{norm}</span>;
}
function statusClass(st: string): string {
  const norm = normalizeStatusValue(st);
  if (norm === 'New') return 'st-New';
  if (norm === 'Attempted to Contact') return 'st-Attempted';
  if (norm === 'Contacted') return 'st-Contacted';
  if (norm === 'Demo Scheduled') return 'st-Demo';
  if (norm === 'Prospect (Meeting/Demo done)') return 'st-Prospect';
  if (norm === 'Junk Lead') return 'st-Junk';
  if (norm === 'Postponed') return 'st-Postponed';
  if (norm === 'Nurture') return 'st-Nurture';
  if (norm === 'Opportunity') return 'st-Opportunity';
  return 'st-New';
}
function StatusPill({ status }: { status: string }) {
  const norm = normalizeStatusValue(status);
  return <span className={`status ${statusClass(norm)}`}>{norm}</span>;
}

export default function Workspace({ leads, loading, error, reload, me, people, isAdmin, initialOwner, initialAttendedOnly, initialStatus }: Props) {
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
  const members = people.filter(p => p.role === 'member' || leads.some(l => l.owner_id === p.id));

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

  // Leads scoped by owner filter:
  // - Admins see all leads or filter by owner
  // - Sales members see their own leads + any leads of allowed_member_ids (configured by Admin)
  const scoped = useMemo(() => {
    if (isAdmin) {
      return leads.filter(l => owner === 'all' || l.owner_id === owner);
    }
    const myAllowed = new Set([me.id, ...(me.allowed_member_ids || [])]);
    if (owner === 'all') {
      return leads.filter(l => myAllowed.has(l.owner_id));
    }
    return leads.filter(l => myAllowed.has(l.owner_id) && l.owner_id === owner);
  }, [leads, owner, isAdmin, me.id, me.allowed_member_ids]);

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
          l.contact_no,
          l.email,
          lCompany,
          l.brand,
          nameOf(l.owner_id),
          l.comments,
          l.followup2_comments
        ].filter(Boolean).join(' ').toLowerCase().includes(needle))
      );
    });
  }, [scoped, stage, brandFilter, companyFilter, designationFilter, source, status, pendingOnly, attendedOnly, q, people, me]);

  const attendedCount = scoped.filter(isAttendedLead).length;
  const pendingCount = scoped.filter(isPendingFollowup).length;
  const inProgressCount = scoped.filter(l => ['Qualified', 'Opportunity', 'Pilot/POC', 'Proposal', 'Value Negotiation'].includes(normalizeStageValue(l.lead_stage))).length;
  const wonCount = scoped.filter(l => ['Closed Won', 'Client'].includes(normalizeStageValue(l.lead_stage))).length;
  const activeCount = scoped.filter(l => !['Closed Lost'].includes(normalizeStageValue(l.lead_stage)) && !['Junk Lead', 'Postponed'].includes(normalizeStatusValue(l.lead_status))).length;
  const winRate = scoped.length ? Math.round((wonCount / scoped.length) * 100) : 0;
  const sources = [...new Set([...SOURCES, ...leads.map(l => l.lead_source)])];

  const openLead = (lead: Lead | null) => setEditor({ open: true, lead });

  const title = isAdmin
    ? (owner === 'all' ? 'Whole team pipeline' : `${nameOf(owner)}\u2019s pipeline`)
    : (me.allowed_member_ids && me.allowed_member_ids.length > 0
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
              onClick={() => { setStage(stage === s.key ? null : s.key); }}>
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
        {(isAdmin || (me.allowed_member_ids && me.allowed_member_ids.length > 0)) && (
          <select value={owner} onChange={e => setOwner(e.target.value)} aria-label="Filter by owner">
            <option value="all">{isAdmin ? 'All members' : 'All accessible leads'}</option>
            {!isAdmin && <option value={me.id}>My leads only</option>}
            {isAdmin ? (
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
        <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="all">All statuses</option>
          {STATUSES.map(s => <option key={s}>{s}</option>)}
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
        <button
          className="btn"
          style={attendedOnly ? { background: '#0F172A', color: '#FFFFFF', fontWeight: 700 } : {}}
          onClick={() => downloadLeadsCsv(filtered, people.length ? people : [me], `${owner === 'all' ? 'leads' : nameOf(owner).toLowerCase().replace(/\s+/g, '-')}-${attendedOnly ? 'attended-' : ''}${today()}.csv`)}
          title={attendedOnly ? `Download only the ${filtered.length} attended leads as CSV` : 'Export all filtered leads as CSV'}
        >
          {attendedOnly ? `Download Attended (${filtered.length})` : 'Export CSV'}
        </button>
        {isAdmin && <button className="btn" onClick={() => setImportOpen(true)}>📥 Import Excel / CSV</button>}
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
          {/* Admin Multi-Select Bulk Action Bar */}
          {isAdmin && selectedLeadIds.size > 0 && (
            <div style={{
              background: '#FEF2F2',
              border: '1.5px solid #FCA5A5',
              borderRadius: 12,
              padding: '12px 18px',
              marginBottom: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
              boxShadow: '0 4px 6px -1px rgba(220, 38, 38, 0.08)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 20 }}>🗑️</span>
                <div>
                  <div style={{ fontWeight: 800, color: '#991B1B', fontSize: 14 }}>
                    {selectedLeadIds.size} {selectedLeadIds.size === 1 ? 'lead' : 'leads'} selected
                  </div>
                  <div style={{ fontSize: 11, color: '#7F1D1D' }}>
                    Multi-select delete: Delete all selected leads together with one click.
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="btn"
                  style={{ background: '#FFFFFF', borderColor: '#CBD5E1', fontSize: 12, fontWeight: 600 }}
                  onClick={() => setSelectedLeadIds(new Set())}
                >
                  Deselect All
                </button>
                <button
                  type="button"
                  className="btn danger"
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
                  🗑️ Delete {selectedLeadIds.size} Selected {selectedLeadIds.size === 1 ? 'Lead' : 'Leads'}
                </button>
              </div>
            </div>
          )}

          {view === 'table' ? (
            <>
              <div className="table-wrap leads">
              <table>
                <thead><tr>
                  {isAdmin && (
                    <th style={{ width: 38, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={filtered.length > 0 && selectedLeadIds.size === filtered.length}
                        onChange={e => {
                          if (e.target.checked) {
                            setSelectedLeadIds(new Set(filtered.map(l => l.id)));
                          } else {
                            setSelectedLeadIds(new Set());
                          }
                        }}
                        aria-label="Select/Deselect all visible leads"
                        title="Select / Deselect all visible leads"
                        style={{ cursor: 'pointer', transform: 'scale(1.15)' }}
                      />
                    </th>
                  )}
                  <th>First Name</th><th>Last Name</th><th>Designation</th><th>Contact No</th>
                  <th>Email</th><th>Company</th><th>Brand</th><th>Ownership</th><th>Lead Date</th><th>Lead Source</th><th>Lead Stage</th>
                  <th>Date of Connect</th><th>Comments</th><th>Follow-up 2 Date</th><th>Comments</th><th>Lead Status</th>
                  {isAdmin && <th style={{ textAlign: 'center', width: 70 }}>Action</th>}
                </tr></thead>
                <tbody>
                  {filtered.map(l => (
                    <tr key={l.id} tabIndex={0} onClick={() => openLead(l)} onKeyDown={e => { if (e.key === 'Enter') openLead(l); }} style={selectedLeadIds.has(l.id) ? { background: '#FEF2F2' } : {}}>
                      {isAdmin && (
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
                    <td>
                      {l.contact_no && isValidContactNo(l.contact_no) ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap' }}>
                          <a href={`tel:${l.contact_no}`} onClick={e => e.stopPropagation()} style={{ color: '#2563EB', textDecoration: 'none', fontWeight: 600 }}>
                            {l.contact_no}
                          </a>
                          {cleanPhoneForWhatsApp(l.contact_no) && (
                            <a
                              href={`https://wa.me/${cleanPhoneForWhatsApp(l.contact_no)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={e => e.stopPropagation()}
                              title={`Chat on WhatsApp`}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: 22,
                                height: 22,
                                borderRadius: 6,
                                background: '#25D366',
                                color: '#FFFFFF',
                                textDecoration: 'none',
                                fontSize: 12,
                                flexShrink: 0
                              }}
                            >
                              💬
                            </a>
                          )}
                        </div>
                      ) : '—'}
                    </td>
                    <td>{l.email}</td>
                    <td><strong>{displayCompany(l)}</strong></td>
                    <td><strong>{l.brand}</strong></td>
                    <td>
                      {isAdmin ? (
                        <select
                          value={l.owner_id}
                          onClick={e => e.stopPropagation()}
                          onChange={async (e) => {
                            e.stopPropagation();
                            const newOwnerId = e.target.value;
                            if (newOwnerId === l.owner_id) return;
                            const newName = nameOf(newOwnerId);
                            const { error } = await supabase.from('leads').update({ owner_id: newOwnerId }).eq('id', l.id);
                            if (error) {
                              toast.show(`Could not reallocate lead: ${error.message}`);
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
                    <td>{fmtDate(l.connect_date)}</td>
                    <td className="cm"><div title={l.comments ?? ''}>{l.comments || '—'}</div></td>
                    <td><FollowUp l={l} /></td>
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
            {filtered.map(l => (
              <button key={l.id} className="card" onClick={() => openLead(l)}>
                <div className="card-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {isAdmin && (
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
                    <div><h3>{displayCompany(l)}</h3><div className="em">{l.email} ({l.brand})</div></div>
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
                </dl>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="lead-grid">
          {filtered.map(l => (
            <div key={l.id} className="grid-card" tabIndex={0} onClick={() => openLead(l)} onKeyDown={e => { if (e.key === 'Enter') openLead(l); }}>
              <div className="gc-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {isAdmin && (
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
                {l.email}
              </div>
              <div className="gc-body">
                {l.designation && <div className="gc-row"><span className="gc-label">Role:</span> <span>{l.designation}</span></div>}
                {l.contact_no && isValidContactNo(l.contact_no) && (
                  <div className="gc-row" style={{ alignItems: 'center' }}>
                    <span className="gc-label">Contact:</span>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <a href={`tel:${l.contact_no}`} onClick={e => e.stopPropagation()} style={{ color: '#2563EB', textDecoration: 'none', fontWeight: 600 }}>
                        {l.contact_no}
                      </a>
                      {cleanPhoneForWhatsApp(l.contact_no) && (
                        <a
                          href={`https://wa.me/${cleanPhoneForWhatsApp(l.contact_no)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={e => e.stopPropagation()}
                          title="Chat on WhatsApp"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: 20,
                            height: 20,
                            borderRadius: 6,
                            background: '#25D366',
                            color: '#FFFFFF',
                            textDecoration: 'none',
                            fontSize: 11
                          }}
                        >
                          💬
                        </a>
                      )}
                    </div>
                  </div>
                )}
                <div className="gc-row"><span className="gc-label">Stage:</span> <StagePill stage={l.lead_stage} /></div>
                <div className="gc-row"><span className="gc-label">Ownership:</span> <span className="owner"><span className="avatar">{initials(nameOf(l.owner_id))}</span>{nameOf(l.owner_id)}</span></div>
                <div className="gc-row"><span className="gc-label">Lead Date:</span> <span>{fmtDate(l.lead_date)}</span></div>
                <div className="gc-row"><span className="gc-label">Source:</span> <span>{l.lead_source}</span></div>
                {l.followup2_date && <div className="gc-row"><span className="gc-label">Follow-up 2:</span> <FollowUp l={l} /></div>}
                {l.comments && <div className="gc-comments" title={l.comments}>💬 {l.comments}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )}

      <LeadEditor
        open={editor.open}
        lead={editor.lead}
        me={me}
        people={isAdmin ? people : [me]}
        isAdmin={isAdmin}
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

function FollowUp({ l }: { l: Lead }) {
  const isPending = isPendingFollowup(l);
  if (!l.followup2_date) {
    if (isPending) {
      return <span className="overdue" style={{ color: '#EA580C', fontWeight: 700 }}>Pending</span>;
    }
    return <>—</>;
  }
  return <span className={isPending ? 'overdue' : ''}>{fmtDate(l.followup2_date)}{isPending ? ' (pending)' : ''}</span>;
}
