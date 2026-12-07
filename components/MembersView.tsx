'use client';
import { useMemo, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { deleteMember, inviteMember, resendMemberInvite, updateMember, updateMemberSharedAccess } from '@/app/admin/actions';
import { formatMemberName, initials } from '@/lib/format';
import type { Lead, Profile, Role } from '@/lib/types';
import { useToast } from './Toast';

export default function MembersView({ people, me, leads }: { people: Profile[]; me: Profile; leads: Lead[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [err, setErr] = useState('');
  const [sharedModal, setSharedModal] = useState<Profile | null>(null);
  const [sharedTab, setSharedTab] = useState<'companies' | 'members'>('companies');
  const [allowedIds, setAllowedIds] = useState<string[]>([]);
  const [allowedCompanies, setAllowedCompanies] = useState<string[]>([]);
  const [companySearch, setCompanySearch] = useState('');

  const companyOptions = useMemo(() => {
    const counts = new Map<string, number>();
    leads.forEach(l => {
      const comp = (l.company || '').trim();
      if (!comp || comp === '—') return;
      counts.set(comp, (counts.get(comp) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([comp, count]) => ({ name: comp, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [leads]);

  function onInvite(e: FormEvent) {
    e.preventDefault();
    setErr('');
    start(async () => {
      const r = await inviteMember({ email, fullName: name, role, password });
      if (!r.ok) { setErr(r.message); return; }
      setEmail(''); setName(''); setPassword(''); setRole('member');
      toast.show(r.message);
      router.refresh();
    });
  }

  function resend(targetEmail: string) {
    start(async () => {
      const r = await resendMemberInvite(targetEmail);
      toast.show(r.message);
      if (r.ok) router.refresh();
    });
  }

  function remove(id: string, memberName: string) {
    if (!confirm(`Are you sure you want to delete ${memberName}? This will permanently remove their account and reassign their leads to you.`)) return;
    start(async () => {
      const r = await deleteMember(id);
      toast.show(r.message);
      if (r.ok) router.refresh();
    });
  }

  function change(id: string, patch: { role?: Role; active?: boolean }) {
    start(async () => {
      const r = await updateMember(id, patch);
      toast.show(r.message);
      if (r.ok) router.refresh();
    });
  }

  function saveSharedAccess() {
    if (!sharedModal) return;
    start(async () => {
      const r = await updateMemberSharedAccess(sharedModal.id, allowedIds, allowedCompanies);
      toast.show(r.message);
      if (r.ok) {
        setSharedModal(null);
        router.refresh();
      }
    });
  }

  return (
    <>
      <div className="strip-head"><h2>Members</h2><span className="hint">Invite sales members and control who can sign in</span></div>

      <form className="panel" onSubmit={onInvite}>
        <strong>Add / Invite a member</strong>
        <p className="muted small">Set a password to create the account directly so they can sign in immediately, or leave it empty to send an email invite link.</p>
        {err && <div className="alert" role="alert">{err}</div>}
        <div className="invite-row">
          <label className="f">Full name<input value={name} onChange={e => setName(e.target.value)} placeholder="Riya Shah" required /></label>
          <label className="f">Work email<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="riya@tecnoprism.com" required /></label>
          <label className="f">Password (optional)<input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Min 8 chars" /></label>
          <label className="f">Role
            <select value={role} onChange={e => setRole(e.target.value as Role)}>
              <option value="member">Sales member</option>
              <option value="manager">Manager</option>
              <option value="super_admin">Super Admin (Executive)</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <button className="btn primary" disabled={pending}>{pending ? 'Saving…' : (password ? 'Create member' : 'Send invite')}</button>
        </div>
      </form>

      <div className="table-wrap" style={{ marginTop: 16 }}>
        <table className="members">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Leads</th><th>Access</th></tr></thead>
          <tbody>
            {people.map(p => {
              const nameText = formatMemberName(p);
              return (
                <tr key={p.id} className={p.active ? '' : 'inactive'}>
                  <td><span className="owner"><span className="avatar">{initials(nameText)}</span>{nameText}{p.id === me.id && <span className="muted"> (you)</span>}</span></td>
                  <td>{p.email}</td>
                <td>
                  <select value={p.role} disabled={pending || p.id === me.id} onChange={e => change(p.id, { role: e.target.value as Role })} aria-label={`Role for ${p.full_name}`}>
                    <option value="member">Sales member</option>
                    <option value="manager">Manager</option>
                    <option value="super_admin">Super Admin (Executive)</option>
                    <option value="admin">Admin</option>
                  </select>
                </td>
                <td>{leads.filter(l => l.owner_id === p.id).length}</td>
                <td style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {p.role === 'member' && p.id !== me.id && (() => {
                    const mCount = p.allowed_member_ids?.length || 0;
                    const cCount = p.allowed_companies?.length || 0;
                    const hasAny = mCount > 0 || cCount > 0;
                    const summaryParts = [
                      ...(cCount > 0 ? [`${cCount} Co.`] : []),
                      ...(mCount > 0 ? [`${mCount} Mem.`] : []),
                    ];
                    return (
                      <button
                        type="button"
                        className="btn"
                        style={{
                          background: hasAny ? '#EFF6FF' : '#F8FAFC',
                          color: hasAny ? '#1D4ED8' : '#475569',
                          borderColor: hasAny ? '#BFDBFE' : '#CBD5E1',
                          fontSize: 12,
                          padding: '5px 10px',
                          fontWeight: 600
                        }}
                        disabled={pending}
                        onClick={() => {
                          setSharedModal(p);
                          setAllowedIds(p.allowed_member_ids || []);
                          setAllowedCompanies(p.allowed_companies || []);
                          setCompanySearch('');
                          setSharedTab('companies');
                        }}
                        title="Configure company-wise or member-wise access for this user"
                      >
                        🔗 {hasAny ? `Shared (${summaryParts.join(', ')})` : 'Share Access'}
                      </button>
                    );
                  })()}
                  {p.id === me.id ? <span className="muted">Active (You)</span> : (
                    <>
                      <button type="button" className="btn outline" disabled={pending} onClick={() => resend(p.email)}>
                        Resend invite
                      </button>
                      <button type="button" className="btn danger" disabled={pending} onClick={() => remove(p.id, p.full_name || p.email)}>
                        Delete
                      </button>
                    </>
                  )}
                </td>
              </tr>
            );
            })}
          </tbody>
        </table>
      </div>

      {sharedModal && (
        <>
          <div className="scrim open" onClick={() => !pending && setSharedModal(null)} />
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
              width: 'min(540px, 92vw)',
              padding: 24,
              border: '1px solid #E2E8F0'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#0F172A' }}>
                  Shared Access: {sharedModal.full_name || sharedModal.email}
                </h3>
                <p style={{ margin: '4px 0 0 0', fontSize: 12, color: '#64748B' }}>
                  Give company-wise or team member-wise access to <strong>{sharedModal.full_name || sharedModal.email}</strong>.
                </p>
              </div>
              <button
                type="button"
                className="btn ghost"
                disabled={pending}
                onClick={() => setSharedModal(null)}
                style={{ padding: '4px 8px' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <button
                type="button"
                className={`btn ${sharedTab === 'companies' ? 'primary' : 'outline'}`}
                style={{ fontSize: 12, padding: '6px 12px' }}
                onClick={() => setSharedTab('companies')}
              >
                🏢 By Company ({allowedCompanies.length})
              </button>
              <button
                type="button"
                className={`btn ${sharedTab === 'members' ? 'primary' : 'outline'}`}
                style={{ fontSize: 12, padding: '6px 12px' }}
                onClick={() => setSharedTab('members')}
              >
                👤 By Team Member ({allowedIds.length})
              </button>
            </div>

            {sharedTab === 'companies' ? (
              <div>
                <input
                  type="search"
                  placeholder="Search company name…"
                  value={companySearch}
                  onChange={e => setCompanySearch(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #CBD5E1', marginBottom: 10, fontSize: 13 }}
                />
                <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: 10, padding: 10, marginBottom: 16 }}>
                  {companyOptions
                    .filter(c => !companySearch.trim() || c.name.toLowerCase().includes(companySearch.trim().toLowerCase()))
                    .map(c => {
                      const isChecked = allowedCompanies.some(ac => ac.toLowerCase() === c.name.toLowerCase());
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
                            borderBottom: '1px solid #F1F5F9'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={e => {
                                if (e.target.checked) {
                                  setAllowedCompanies(prev => Array.from(new Set([...prev, c.name])));
                                } else {
                                  setAllowedCompanies(prev => prev.filter(ac => ac.toLowerCase() !== c.name.toLowerCase()));
                                }
                              }}
                            />
                            <span style={{ fontSize: 13, fontWeight: isChecked ? 700 : 500, color: '#0F172A' }}>
                              {c.name}
                            </span>
                          </div>
                          <span style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>
                            {c.count} leads
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            ) : (
              <div style={{ maxHeight: 300, overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: 10, padding: 12, marginBottom: 16 }}>
                {people.filter(other => other.id !== sharedModal.id).map(other => {
                  const isChecked = allowedIds.includes(other.id);
                  const leadCount = leads.filter(l => l.owner_id === other.id).length;
                  return (
                    <label
                      key={other.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: isChecked ? '#EFF6FF' : 'transparent',
                        cursor: 'pointer',
                        borderBottom: '1px solid #F1F5F9'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={e => {
                            if (e.target.checked) {
                              setAllowedIds(prev => [...prev, other.id]);
                            } else {
                              setAllowedIds(prev => prev.filter(id => id !== other.id));
                            }
                          }}
                        />
                        <span style={{ fontSize: 13, fontWeight: isChecked ? 700 : 500, color: '#0F172A' }}>
                          {other.full_name || other.email}
                          <span style={{ fontSize: 11, color: '#64748B', marginLeft: 6 }}>
                            ({other.role === 'admin' ? 'Admin' : other.role === 'super_admin' ? 'Super Admin' : other.role === 'manager' ? 'Manager' : 'Sales'})
                          </span>
                        </span>
                      </div>
                      <span style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>
                        {leadCount} leads
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn"
                disabled={pending}
                onClick={() => setSharedModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={pending}
                onClick={saveSharedAccess}
              >
                {pending ? 'Saving…' : 'Save Access'}
              </button>
            </div>
          </div>
        </>
      )}

      {toast.node}
    </>
  );
}
