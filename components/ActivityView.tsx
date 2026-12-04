'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { describeActivity, fmtDateTime } from '@/lib/format';
import type { Activity, Profile } from '@/lib/types';

type TimeRange = '7d' | '24h' | '30d' | 'all';

const RANGE_LABELS: Record<TimeRange, string> = {
  '7d': 'Last 7 days (1 week)',
  '24h': 'Last 24 hours',
  '30d': 'Last 30 days',
  all: 'All recent (up to 1,000)'
};

function getSinceIso(range: TimeRange): string | null {
  if (range === 'all') return null;
  const days = range === '24h' ? 1 : range === '7d' ? 7 : 30;
  return new Date(Date.now() - days * 86400000).toISOString();
}

export default function ActivityView({ people, useServerEndpoint = false }: { people: Profile[]; useServerEndpoint?: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const [items, setItems] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [actor, setActor] = useState('all');
  const [range, setRange] = useState<TimeRange>('7d');
  const nameOf = (id: string) => people.find(p => p.id === id)?.full_name ?? 'Unknown';

  const load = useCallback(async () => {
    setLoading(true);
    const sinceIso = getSinceIso(range);

    if (useServerEndpoint) {
      try {
        const params = new URLSearchParams({ resource: 'activity', actor });
        if (sinceIso) params.set('since', sinceIso);
        const res = await fetch(`/api/member-leads?${params.toString()}`, { cache: 'no-store' });
        const json = await res.json();
        setItems((json.items as Activity[]) ?? []);
      } catch {
        setItems([]);
      }
      setLoading(false);
      return;
    }

    const PAGE = 1000;
    const MAX_ROWS = sinceIso ? 5000 : 1000;
    const collected: Activity[] = [];

    for (let from = 0; from < MAX_ROWS; from += PAGE) {
      const to = Math.min(from + PAGE - 1, MAX_ROWS - 1);
      let query = supabase
        .from('lead_activity')
        .select('*')
        .order('created_at', { ascending: false })
        .range(from, to);
      if (actor !== 'all') query = query.eq('actor_id', actor);
      if (sinceIso) query = query.gte('created_at', sinceIso);
      const { data } = await query;
      const batch = (data as Activity[]) ?? [];
      collected.push(...batch);
      if (batch.length < PAGE || collected.length >= MAX_ROWS) break;
    }

    setItems(collected);
    setLoading(false);
  }, [supabase, actor, range, useServerEndpoint]);

  useEffect(() => { load(); }, [load]);

  return (
    <>
      <div className="strip-head">
        <h2>Activity log</h2>
        <span className="hint">
          {loading
            ? 'Loading activity…'
            : `${items.length} ${items.length === 1 ? 'change' : 'changes'} · ${RANGE_LABELS[range]}, newest first`}
        </span>
      </div>
      <div className="toolbar">
        <select value={range} onChange={e => setRange(e.target.value as TimeRange)} aria-label="Filter by time period">
          <option value="7d">Last 7 days (1 week)</option>
          <option value="24h">Last 24 hours</option>
          <option value="30d">Last 30 days</option>
          <option value="all">All recent</option>
        </select>
        <select value={actor} onChange={e => setActor(e.target.value)} aria-label="Filter by person">
          <option value="all">Everyone</option>
          {people.map(p => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
        </select>
        <button className="btn" onClick={load}>Refresh</button>
      </div>
      <div className="log">
        {loading ? <div className="empty">Loading activity…</div>
          : items.length === 0 ? (
            <div className="empty">
              {range === 'all'
                ? 'No activity yet. Changes to leads will appear here.'
                : `No activity in ${RANGE_LABELS[range].toLowerCase()}. Try selecting a longer period.`}
            </div>
          )
          : items.map(a => (
            <div key={a.id} className="log-item">
              <time>{fmtDateTime(a.created_at)}</time>
              <div>
                <strong>{a.actor_name ?? 'System'}</strong> {a.action}{' '}
                <strong>{a.company ? `${a.company} (${a.brand ?? 'Lead'})` : (a.brand ?? 'a lead')}</strong>
                <div className="d">{describeActivity(a, nameOf)}</div>
              </div>
            </div>
          ))}
      </div>
    </>
  );
}
