'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { Lead } from '@/lib/types';
import { enrichLeadRecord, isValidContactNo } from '@/lib/metaHelper';

const PAGE = 1000;
const FOCUS_RELOAD_COOLDOWN_MS = 25000;

export function useLeads(options?: { useMemberScope?: boolean }) {
  const useMemberScope = Boolean(options?.useMemberScope);
  const supabase = useMemo(() => createClient(), []);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const lastLoadedAt = useRef(0);

  const reload = useCallback(async (opts?: { background?: boolean }) => {
    if (inFlight.current) return;
    if (opts?.background && Date.now() - lastLoadedAt.current < FOCUS_RELOAD_COOLDOWN_MS) {
      return;
    }
    inFlight.current = true;
    try {
      const all: Lead[] = [];
      if (useMemberScope) {
        try {
          const res = await fetch('/api/member-leads', { cache: 'no-store' });
          const data = await res.json();
          if (!res.ok) {
            setError(data?.error || 'Could not load shared leads');
            setLoading(false);
            return;
          }
          all.push(...((data.leads as Lead[]) || []));
        } catch (err: any) {
          setError(err?.message || 'Could not load shared leads');
          setLoading(false);
          return;
        }
      } else {
        // RLS decides what comes back: members get their own leads, admins get all.
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await supabase
            .from('leads')
            .select('*')
            .order('lead_date', { ascending: false })
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, from + PAGE - 1);
          if (error) { setError(error.message); setLoading(false); return; }
          all.push(...(data as Lead[]));
          if (!data || data.length < PAGE) break;
        }
      }

      let metaMap: Record<string, any> = {};
      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('sales_lead_metadata_cache_v1');
          if (raw) {
            metaMap = JSON.parse(raw);
            let dirty = false;
            for (const key of Object.keys(metaMap)) {
              if (metaMap[key]?.contactNo && !isValidContactNo(metaMap[key].contactNo)) {
                delete metaMap[key].contactNo;
                dirty = true;
              }
              if (metaMap[key]?.contact_no && !isValidContactNo(metaMap[key].contact_no)) {
                delete metaMap[key].contact_no;
                dirty = true;
              }
              if (metaMap[key]?.mobilePhone && !isValidContactNo(metaMap[key].mobilePhone)) {
                delete metaMap[key].mobilePhone;
                dirty = true;
              }
              if (metaMap[key]?.mobile_phone && !isValidContactNo(metaMap[key].mobile_phone)) {
                delete metaMap[key].mobile_phone;
                dirty = true;
              }
              if (metaMap[key]?.corporatePhone && !isValidContactNo(metaMap[key].corporatePhone)) {
                delete metaMap[key].corporatePhone;
                dirty = true;
              }
              if (metaMap[key]?.corporate_phone && !isValidContactNo(metaMap[key].corporate_phone)) {
                delete metaMap[key].corporate_phone;
                dirty = true;
              }
            }
            if (dirty) {
              localStorage.setItem('sales_lead_metadata_cache_v1', JSON.stringify(metaMap));
            }
          }
        } catch {}
      }

      const enriched = all.map(l => enrichLeadRecord(l, metaMap));

      setLeads(prev => {
        if (prev.length === 0) return enriched;
        const newMap = new Map(enriched.map(l => [l.id, l]));
        // Keep existing leads in their current position, dropping any deleted/unassigned leads
        const updated = prev.filter(p => newMap.has(p.id)).map(p => newMap.get(p.id)!);
        // Prepend any brand-new leads created
        const prevIds = new Set(prev.map(p => p.id));
        const brandNew = enriched.filter(l => !prevIds.has(l.id));
        return [...brandNew, ...updated];
      });
      lastLoadedAt.current = Date.now();
      setError(null);
      setLoading(false);
    } finally {
      inFlight.current = false;
    }
  }, [supabase, useMemberScope]);

  useEffect(() => {
    reload();

    // Backup sync every 60s when tab is visible; primary updates arrive via Supabase Realtime & focus
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        reload({ background: true });
      }
    }, 60000);

    const channel = supabase
      .channel('leads-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => reload(), 300);
      })
      .subscribe();
    const onFocus = () => reload({ background: true });
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      supabase.removeChannel(channel);
      window.removeEventListener('focus', onFocus);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [supabase, reload]);

  return { leads, loading, error, reload };
}
