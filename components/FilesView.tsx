'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { displayCompany, downloadLeadsCsv, fmtDateTime, formatMemberName, initials } from '@/lib/format';
import type { ImportFileRecord, Lead, Profile } from '@/lib/types';
import ImportModal from './ImportModal';
import { useToast } from './Toast';

interface Props {
  leads: Lead[];
  people: Profile[];
  me: Profile;
  isAdmin?: boolean;
  reload: () => Promise<void>;
}

const DISMISSED_HIST_KEY = 'dismissed_historical_import_batches_v1';

export default function FilesView({ leads, people, me, isAdmin: isAdminProp, reload }: Props) {
  const isAdmin = isAdminProp ?? me.role === 'admin';
  const supabase = useMemo(() => createClient(), []);
  const toast = useToast();
  const [serverFiles, setServerFiles] = useState<ImportFileRecord[]>([]);
  const [localFiles, setLocalFiles] = useState<ImportFileRecord[]>([]);
  const [dismissedHist, setDismissedHist] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [viewingFile, setViewingFile] = useState<ImportFileRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ImportFileRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const nameOf = useCallback(
    (id?: string | null) => {
      if (!id) return 'Admin';
      const found = people.find(p => p.id === id);
      return found ? formatMemberName(found) : 'Admin';
    },
    [people]
  );

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/import-files', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setServerFiles(Array.isArray(data.files) ? data.files : []);
      }
    } catch (err) {
      console.warn('Could not fetch import files manifest:', err);
    }

    if (typeof window !== 'undefined') {
      try {
        const listRaw = localStorage.getItem('uploaded_sales_lead_files_v1');
        const listParsed: ImportFileRecord[] = listRaw ? JSON.parse(listRaw) : [];
        const lastRaw = localStorage.getItem('last_uploaded_sales_lead_file');
        const lastParsed = lastRaw ? JSON.parse(lastRaw) : null;
        const combinedLocal: ImportFileRecord[] = Array.isArray(listParsed) ? [...listParsed] : [];
        if (lastParsed && lastParsed.name && !combinedLocal.some(f => f.fileName === lastParsed.name && f.uploadedAt === lastParsed.uploadedAt)) {
          combinedLocal.push({
            id: `last-${lastParsed.uploadedAt || lastParsed.name}`,
            fileName: lastParsed.name,
            size: lastParsed.size || 0,
            uploadedAt: lastParsed.uploadedAt || new Date().toISOString(),
            uploadedBy: lastParsed.uploadedBy || 'Admin',
            totalRows: lastParsed.count || 0,
            insertedCount: lastParsed.count || 0,
          });
        }
        setLocalFiles(combinedLocal);

        const dismissedRaw = localStorage.getItem(DISMISSED_HIST_KEY);
        if (dismissedRaw) setDismissedHist(JSON.parse(dismissedRaw));
      } catch {}
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  // Merge server manifest files + local cache + earlier historical bulk import batches from leads
  const allFiles = useMemo(() => {
    const merged: ImportFileRecord[] = [...serverFiles];

    // Add local browser entries not already in server manifest
    localFiles.forEach(lf => {
      const alreadyOnServer = merged.some(
        sf =>
          sf.fileName === lf.fileName &&
          Math.abs(new Date(sf.uploadedAt).getTime() - new Date(lf.uploadedAt).getTime()) < 60_000
      );
      if (!alreadyOnServer) merged.push(lf);
    });

    // Track all lead IDs already represented by a saved uploaded file record
    const coveredLeadIds = new Set<string>();
    merged.forEach(f => {
      (f.leadIds || []).forEach(id => coveredLeadIds.add(id));
    });

    // Reconstruct earlier historical bulk uploads from existing CRM leads (>= 2 leads imported in same minute by same user)
    const batchMap = new Map<
      string,
      {
        createdAt: string;
        createdById: string;
        leads: Lead[];
      }
    >();

    leads.forEach(l => {
      if (coveredLeadIds.has(l.id)) return;
      const minuteKey = (l.created_at || '').slice(0, 16);
      if (!minuteKey) return;
      const creatorId = l.created_by || l.owner_id || 'unknown';
      const key = `${minuteKey}|${creatorId}`;
      if (!batchMap.has(key)) {
        batchMap.set(key, { createdAt: l.created_at, createdById: creatorId, leads: [] });
      }
      batchMap.get(key)!.leads.push(l);
    });

    const historical: ImportFileRecord[] = [];
    batchMap.forEach((batch, key) => {
      if (batch.leads.length < 2) return;
      const histId = `hist-${key}`;
      if (dismissedHist.includes(histId)) return;

      // Avoid duplicating a saved/local file that matches timestamp within 2 mins & similar count
      const batchTs = new Date(batch.createdAt).getTime();
      const matchesKnownFile = merged.some(f => Math.abs(new Date(f.uploadedAt).getTime() - batchTs) < 120_000);
      if (matchesKnownFile) return;

      const brands = Array.from(new Set(batch.leads.map(l => l.brand).filter(Boolean)));
      const sources = Array.from(new Set(batch.leads.map(l => l.lead_source).filter(Boolean)));
      const owners = Array.from(new Set(batch.leads.map(l => nameOf(l.owner_id)).filter(Boolean)));
      const companies = Array.from(new Set(batch.leads.map(l => l.company?.trim()).filter(Boolean) as string[]));
      const dtLabel = new Date(batch.createdAt).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });

      historical.push({
        id: histId,
        fileName: `${sources[0] || 'Excel'} Import (${dtLabel}) — ${batch.leads.length} leads`,
        size: 0,
        uploadedAt: batch.createdAt,
        uploadedBy: nameOf(batch.createdById),
        uploadedById: batch.createdById,
        totalRows: batch.leads.length,
        insertedCount: batch.leads.length,
        skippedCount: 0,
        brand: brands.join(', '),
        leadSource: sources.join(', '),
        ownerName: owners.slice(0, 3).join(', ') + (owners.length > 3 ? ` +${owners.length - 3}` : ''),
        companies: companies.slice(0, 15),
        leadIds: batch.leads.map(l => l.id),
        isHistorical: true,
      });
    });

    return [...merged, ...historical].sort(
      (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
    );
  }, [serverFiles, localFiles, leads, dismissedHist, nameOf]);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allFiles;
    return allFiles.filter(f =>
      [f.fileName, f.uploadedBy, f.brand, f.leadSource, f.ownerName, ...(f.companies || [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [allFiles, search]);

  const leadMap = useMemo(() => new Map(leads.map(l => [l.id, l])), [leads]);

  const getActiveLeadsForFile = (f: ImportFileRecord): Lead[] => {
    if (!f.leadIds || !f.leadIds.length) return [];
    return f.leadIds.map(id => leadMap.get(id)).filter((x): x is Lead => Boolean(x));
  };

  async function handleDeleteFile(deleteLeadsToo: boolean) {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const activeLeads = getActiveLeadsForFile(deleteTarget);
      const leadIds = activeLeads.map(l => l.id);

      if (deleteTarget.isHistorical) {
        if (deleteLeadsToo && leadIds.length > 0) {
          for (let i = 0; i < leadIds.length; i += 100) {
            const chunk = leadIds.slice(i, i + 100);
            const { error } = await supabase.from('leads').delete().in('id', chunk);
            if (error) throw error;
          }
        }
        const nextDismissed = [...dismissedHist, deleteTarget.id];
        setDismissedHist(nextDismissed);
        if (typeof window !== 'undefined') {
          localStorage.setItem(DISMISSED_HIST_KEY, JSON.stringify(nextDismissed));
        }
        toast.show(
          deleteLeadsToo
            ? `Removed batch and deleted ${leadIds.length} leads.`
            : 'Historical import entry hidden from Files list.'
        );
      } else if (deleteTarget.id.startsWith('local-') || deleteTarget.id.startsWith('last-')) {
        if (deleteLeadsToo && leadIds.length > 0) {
          for (let i = 0; i < leadIds.length; i += 100) {
            const chunk = leadIds.slice(i, i + 100);
            const { error } = await supabase.from('leads').delete().in('id', chunk);
            if (error) throw error;
          }
        }
        if (typeof window !== 'undefined') {
          const listRaw = localStorage.getItem('uploaded_sales_lead_files_v1');
          const arr: ImportFileRecord[] = listRaw ? JSON.parse(listRaw) : [];
          const nextArr = arr.filter(x => x.id !== deleteTarget.id);
          localStorage.setItem('uploaded_sales_lead_files_v1', JSON.stringify(nextArr));
          if (deleteTarget.id.startsWith('last-')) {
            localStorage.removeItem('last_uploaded_sales_lead_file');
          }
          setLocalFiles(nextArr);
        }
        toast.show(
          deleteLeadsToo
            ? `Removed "${deleteTarget.fileName}" and deleted ${leadIds.length} leads.`
            : `Removed "${deleteTarget.fileName}" from Files list.`
        );
      } else {
        const res = await fetch('/api/import-files', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: deleteTarget.id,
            deleteLeads: deleteLeadsToo,
            leadIds,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to delete file');
        setServerFiles(Array.isArray(data.files) ? data.files : []);
        toast.show(
          deleteLeadsToo
            ? `Removed "${deleteTarget.fileName}" and deleted ${data.deletedLeadCount} leads.`
            : `Removed "${deleteTarget.fileName}" from Files list.`
        );
      }

      if (deleteLeadsToo) {
        await reload();
      }
      setDeleteTarget(null);
    } catch (err: any) {
      toast.show(`Error: ${err?.message || 'Could not remove file'}`);
    } finally {
      setDeleting(false);
    }
  }

  const viewingLeads = viewingFile ? getActiveLeadsForFile(viewingFile) : [];

  return (
    <>
      <div className="strip-head">
        <h2>
          Files <span className="count">({allFiles.length})</span>
        </h2>
        <span className="hint">All uploaded Excel / CSV sheets and earlier historical imports</span>
      </div>

      <div className="toolbar">
        <input
          type="search"
          placeholder="Search file name, company, uploader, brand, or source…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ minWidth: 260, flex: '1 1 260px' }}
        />
        <button type="button" className="btn" onClick={loadFiles} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
        <button type="button" className="btn primary" onClick={() => setImportOpen(true)}>
          📥 Upload / Import File
        </button>
      </div>

      {loading && allFiles.length === 0 ? (
        <div className="table-wrap">
          <div className="empty">Loading uploaded files…</div>
        </div>
      ) : filteredFiles.length === 0 ? (
        <div className="table-wrap">
          <div className="empty">
            {search ? (
              <>
                No files match “{search}”.{' '}
                <button type="button" className="linkish" onClick={() => setSearch('')}>
                  Clear search
                </button>
              </>
            ) : (
              'No uploaded files found yet. Click "Upload / Import File" to import your first Excel or CSV sheet.'
            )}
          </div>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>File / Import Batch</th>
                <th>Uploaded By</th>
                <th>Date & Time</th>
                <th>Brand</th>
                <th>Lead Source</th>
                <th>Companies</th>
                <th>Leads in CRM</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredFiles.map(f => {
                const activeLeads = getActiveLeadsForFile(f);
                const activeCount = activeLeads.length;
                const isCsv = f.fileName.toLowerCase().endsWith('.csv');

                return (
                  <tr key={f.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 9,
                            background: f.isHistorical ? '#FEF3C7' : isCsv ? '#ECFDF5' : '#EFF6FF',
                            color: f.isHistorical ? '#B45309' : isCsv ? '#059669' : '#2563EB',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 16,
                            flexShrink: 0,
                          }}
                        >
                          {f.isHistorical ? '🗄️' : isCsv ? '📄' : '📊'}
                        </span>
                        <div>
                          <div style={{ fontWeight: 700, color: '#0F172A' }}>{f.fileName}</div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2, flexWrap: 'wrap' }}>
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: '1px 7px',
                                borderRadius: 999,
                                background: f.isHistorical ? '#FEF3C7' : '#DCFCE7',
                                color: f.isHistorical ? '#92400E' : '#166534',
                              }}
                            >
                              {f.isHistorical ? 'Earlier Import' : 'Uploaded File'}
                            </span>
                            {f.size > 0 && (
                              <span className="small muted">{(f.size / 1024).toFixed(1)} KB</span>
                            )}
                            {f.skippedCount ? (
                              <span className="small muted">• {f.skippedCount} duplicates skipped</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="owner">
                        <span className="avatar">{initials(f.uploadedBy)}</span>
                        {f.uploadedBy}
                      </span>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(f.uploadedAt)}</td>
                    <td>
                      <strong>{f.brand || '—'}</strong>
                    </td>
                    <td>{f.leadSource || '—'}</td>
                    <td style={{ maxWidth: 220 }}>
                      {f.companies && f.companies.length > 0 ? (
                        <span title={f.companies.join(', ')}>
                          {f.companies.slice(0, 2).join(', ')}
                          {f.companies.length > 2 ? ` (+${f.companies.length - 2})` : ''}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <span
                        style={{
                          fontWeight: 700,
                          color: activeCount > 0 ? '#0369A1' : '#64748B',
                          background: activeCount > 0 ? '#E0F2FE' : '#F1F5F9',
                          padding: '3px 10px',
                          borderRadius: 999,
                          fontSize: 12,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {activeCount > 0 ? `${activeCount} active` : `${f.insertedCount} imported`}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 6, justifyContent: 'flex-end' }}>
                        {activeCount > 0 && (
                          <button
                            type="button"
                            className="btn outline"
                            style={{ padding: '5px 10px', fontSize: 12 }}
                            onClick={() => setViewingFile(f)}
                          >
                            👁️ View Leads ({activeCount})
                          </button>
                        )}
                        {(f.storagePath || activeCount > 0) && (
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '5px 10px', fontSize: 12 }}
                            onClick={() => {
                              if (f.storagePath) {
                                window.location.href = `/api/import-files?downloadId=${encodeURIComponent(f.id)}`;
                              } else {
                                downloadLeadsCsv(
                                  activeLeads,
                                  people,
                                  `${f.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}.csv`
                                );
                              }
                            }}
                            title={f.storagePath ? 'Download original uploaded file' : 'Export leads from this batch as CSV'}
                          >
                            ⬇️ Download
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn danger"
                            style={{ padding: '5px 10px', fontSize: 12 }}
                            onClick={() => setDeleteTarget(f)}
                          >
                            🗑️ Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Upload / Import Modal right from Files tab */}
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        me={me}
        people={people}
        reload={reload}
        leads={leads}
        onImported={loadFiles}
      />

      {/* Drawer showing all leads belonging to the selected file */}
      {viewingFile && (
        <>
          <div className="scrim open" onClick={() => setViewingFile(null)} />
          <div className="drawer open" style={{ width: 'min(760px, 100%)' }}>
            <div className="dr-head">
              <div>
                <h2 style={{ margin: 0 }}>{viewingFile.fileName}</h2>
                <div className="small muted">
                  {viewingLeads.length} active leads • Uploaded by {viewingFile.uploadedBy} on{' '}
                  {fmtDateTime(viewingFile.uploadedAt)}
                </div>
              </div>
              <button type="button" className="btn ghost" onClick={() => setViewingFile(null)}>
                ✕
              </button>
            </div>
            <div className="dr-body">
              <div className="table-wrap" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Designation</th>
                      <th>Mobile Phone</th>
                      <th>Corporate Phone</th>
                      <th>Email</th>
                      <th>Company</th>
                      <th>Ownership</th>
                      <th>Stage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewingLeads.map(l => (
                      <tr key={l.id}>
                        <td>{[l.first_name, l.last_name].filter(Boolean).join(' ') || '—'}</td>
                        <td>{l.designation || '—'}</td>
                        <td>{l.mobile_phone || '—'}</td>
                        <td>{l.corporate_phone || '—'}</td>
                        <td>{l.email}</td>
                        <td>
                          <strong>{displayCompany(l)}</strong>
                        </td>
                        <td>{nameOf(l.owner_id)}</td>
                        <td>{l.lead_stage}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="dr-foot">
              <button
                type="button"
                className="btn"
                onClick={() =>
                  downloadLeadsCsv(
                    viewingLeads,
                    people,
                    `${viewingFile.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}.csv`
                  )
                }
              >
                ⬇️ Export CSV ({viewingLeads.length})
              </button>
              <button type="button" className="btn primary" onClick={() => setViewingFile(null)}>
                Done
              </button>
            </div>
          </div>
        </>
      )}

      {/* Delete File / Rollback Leads Confirmation Modal */}
      {deleteTarget && (
        <>
          <div className="scrim open" onClick={() => !deleting && setDeleteTarget(null)} />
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
              width: 'min(480px, 92vw)',
              padding: 24,
              border: '1px solid #FECACA',
            }}
          >
            <h3 style={{ margin: '0 0 8px 0', fontSize: 18, fontWeight: 800, color: '#991B1B' }}>
              Remove “{deleteTarget.fileName}”?
            </h3>
            <p style={{ margin: '0 0 18px 0', fontSize: 13, color: '#475569', lineHeight: 1.5 }}>
              {getActiveLeadsForFile(deleteTarget).length > 0 ? (
                <>
                  This file currently has{' '}
                  <strong>{getActiveLeadsForFile(deleteTarget).length} active leads</strong> in the CRM.
                  Choose whether to remove only the file entry or also delete those leads from the database.
                </>
              ) : (
                'Remove this file record from the Files list?'
              )}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn outline"
                disabled={deleting}
                onClick={() => handleDeleteFile(false)}
              >
                {deleting ? 'Working…' : 'Remove File Only'}
              </button>
              {getActiveLeadsForFile(deleteTarget).length > 0 && (
                <button
                  type="button"
                  className="btn danger"
                  disabled={deleting}
                  onClick={() => handleDeleteFile(true)}
                >
                  {deleting
                    ? 'Deleting…'
                    : `🗑️ Delete File & ${getActiveLeadsForFile(deleteTarget).length} Leads`}
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {toast.node}
    </>
  );
}
