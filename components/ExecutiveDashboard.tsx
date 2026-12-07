'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { STAGES } from '@/lib/constants';
import {
  addDays,
  displayCompany,
  fmtDate,
  formatMemberName,
  isAttendedLead,
  isPendingFollowup,
  normalizeStageValue,
  normalizeStatusValue
} from '@/lib/format';
import type { Lead, Profile } from '@/lib/types';

interface Props {
  me: Profile;
  initialLeads?: Lead[];
  initialProfiles?: Profile[];
}

interface DealRow {
  id: string;
  company: string;
  member: string;
  ownerId: string;
  stage: string;
  status: string;
  solution: string;
  source: string;
  created: Date;
  createdYmd: string;
  next: Date | null;
  nextYmd: string;
  overdue: boolean;
  engaged: boolean;
  demoScheduled: boolean;
  demoDone: boolean;
  mql: boolean;
}

type PeriodKey = 'month' | '365' | 'fy' | 'q' | '90' | '30' | 'all';
type SortKey = 'company' | 'member' | 'solution' | 'stage' | 'status' | 'created' | 'next';

const DAY_MS = 86400000;

const STAGE_ORDER = STAGES.map(s => s.key);
const FUNNEL_STAGES = STAGE_ORDER.filter(k => k !== 'Closed Lost');
const OPEN_STAGES = new Set(['Discovery', 'Qualified', 'Opportunity', 'Pilot/POC', 'Proposal', 'Value Negotiation']);
const WON_STAGES = new Set(['Closed Won', 'Client']);

const STAGE_HEX: Record<string, string> = {
  Discovery: '#64748B',
  Qualified: '#0EA5E9',
  Opportunity: '#3B82F6',
  'Pilot/POC': '#6366F1',
  Proposal: '#F59E0B',
  'Value Negotiation': '#EC4899',
  'Closed Lost': '#94A3B8',
  'Closed Won': '#10B981',
  Client: '#059669'
};

const CATEGORICAL_PALETTE = [
  '#FF6B00', // Tecnoprism primary orange
  '#0EA5E9', // sky blue
  '#6366F1', // indigo
  '#10B981', // emerald
  '#EC4899', // pink
  '#D97706', // amber
  '#3B82F6', // blue
  '#8B5CF6'  // violet
];

const PERIOD_LABELS: Record<PeriodKey, string> = {
  month: 'This month',
  '30': 'Last 30 days',
  q: 'This quarter',
  '90': 'Last 90 days',
  fy: 'This FY (from 1 Apr)',
  '365': 'Last 12 months',
  all: 'All time'
};

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

function parseYmd(s: string | null | undefined): Date | null {
  if (!s) return null;
  const clean = s.trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function getTodayDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function startOfPeriod(period: PeriodKey, todayDate: Date): Date | null {
  if (period === 'all') return null;
  if (period === 'month') {
    return new Date(todayDate.getFullYear(), todayDate.getMonth(), 1);
  }
  if (period === 'fy') {
    const y = todayDate.getMonth() >= 3 ? todayDate.getFullYear() : todayDate.getFullYear() - 1;
    return new Date(y, 3, 1);
  }
  if (period === 'q') {
    return new Date(todayDate.getFullYear(), Math.floor(todayDate.getMonth() / 3) * 3, 1);
  }
  return new Date(todayDate.getTime() - Number(period) * DAY_MS);
}

function useContainerSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize(prev =>
        prev.width === Math.round(rect.width) && prev.height === Math.round(rect.height)
          ? prev
          : { width: Math.round(rect.width), height: Math.round(rect.height) }
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return [ref, size] as const;
}

function pctText(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)}%` : '—';
}

export default function ExecutiveDashboard({ me, initialLeads = [], initialProfiles = [] }: Props) {
  const [leads, setLeads] = useState<Lead[]>(initialLeads);
  const [profiles, setProfiles] = useState<Profile[]>(initialProfiles);
  const [loading, setLoading] = useState(initialLeads.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  // Filters
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [companyFilter, setCompanyFilter] = useState('');
  const [memberFilter, setMemberFilter] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [solutionFilter, setSolutionFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [monthlyTarget, setMonthlyTarget] = useState<number>(20);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem('exec_monthly_mql_target_v1');
      if (saved !== null && !Number.isNaN(Number(saved))) {
        setMonthlyTarget(Math.max(0, Number(saved)));
      }
    } catch {}
  }, []);

  const updateMonthlyTarget = (val: number) => {
    const clean = Math.max(0, val);
    setMonthlyTarget(clean);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('exec_monthly_mql_target_v1', String(clean));
      } catch {}
    }
  };

  // Deals search & sort
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('created');
  const [sortDir, setSortDir] = useState<1 | -1>(-1);

  // Tooltip state
  const [tip, setTip] = useState<{ visible: boolean; x: number; y: number; title: string; lines: string[] }>({
    visible: false,
    x: 0,
    y: 0,
    title: '',
    lines: []
  });
  const [trendHoverIndex, setTrendHoverIndex] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/executive-dashboard', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not load executive pipeline');
      }
      setLeads(data.leads || []);
      setProfiles(data.profiles || []);
      setLastSyncedAt(data.generatedAt || new Date().toISOString());
    } catch (err: any) {
      setError(err?.message || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const showTip = useCallback((e: React.PointerEvent, title: string, lines: string[]) => {
    const pad = 14;
    const x = Math.min(window.innerWidth - 250, Math.max(8, e.clientX + pad));
    const y = Math.min(window.innerHeight - 110, Math.max(8, e.clientY + pad));
    setTip({ visible: true, x, y, title, lines });
  }, []);

  const hideTip = useCallback(() => {
    setTip(prev => (prev.visible ? { ...prev, visible: false } : prev));
  }, []);

  const toggleFilter = useCallback((key: 'company' | 'member' | 'stage' | 'solution' | 'source', val: string) => {
    if (key === 'company') setCompanyFilter(prev => (prev === val ? '' : val));
    if (key === 'member') setMemberFilter(prev => (prev === val ? '' : val));
    if (key === 'stage') setStageFilter(prev => (prev === val ? '' : val));
    if (key === 'solution') setSolutionFilter(prev => (prev === val ? '' : val));
    if (key === 'source') setSourceFilter(prev => (prev === val ? '' : val));
  }, []);

  const resetFilters = () => {
    setPeriod('month');
    setMonthFilter('');
    setCompanyFilter('');
    setMemberFilter('');
    setStageFilter('');
    setSolutionFilter('');
    setSourceFilter('');
    setSearchQuery('');
  };

  const todayDate = useMemo(() => getTodayDate(), []);

  const profileMap = useMemo(() => {
    const map = new Map<string, Profile>();
    for (const p of profiles) map.set(p.id, p);
    return map;
  }, [profiles]);

  const allDeals = useMemo<DealRow[]>(() => {
    return leads.map(l => {
      const owner = profileMap.get(l.owner_id);
      const member = formatMemberName(owner, 'Unassigned');
      const companyRaw = displayCompany(l);
      const company = companyRaw === '—' ? 'Unspecified Company' : companyRaw;
      const stage = normalizeStageValue(l.lead_stage);
      const status = normalizeStatusValue(l.lead_status);
      const solution = (l.brand || 'Tecnoprism').trim() || 'Tecnoprism';
      const source = (l.lead_source || 'Other').trim() || 'Other';

      const createdYmd = (l.lead_date || l.created_at || '').slice(0, 10);
      const created = parseYmd(l.lead_date) || parseYmd(l.created_at) || todayDate;

      const hasFollowup2Taken = Boolean(l.followup2_comments && l.followup2_comments.trim());
      const firstConnect = (l.connect_date || (l as any).date_of_connect || '').slice(0, 10);
      let nextYmd = '';
      if (!hasFollowup2Taken && OPEN_STAGES.has(stage) && !['Opportunity', 'Postponed', 'Junk Lead'].includes(status)) {
        if (l.followup2_date) {
          nextYmd = l.followup2_date.slice(0, 10);
        } else if (firstConnect) {
          nextYmd = addDays(firstConnect, 7);
        }
      }
      const next = nextYmd ? parseYmd(nextYmd) : null;
      const overdue = OPEN_STAGES.has(stage) && isPendingFollowup(l);

      const stageIdx = STAGE_ORDER.indexOf(stage);
      const engaged = isAttendedLead(l) || stage !== 'Discovery';
      const demoDone = status === 'Prospect (Meeting/Demo done)' || stageIdx >= STAGE_ORDER.indexOf('Proposal');
      const demoScheduled =
        status === 'Demo Scheduled' || demoDone || stageIdx >= STAGE_ORDER.indexOf('Pilot/POC');
      const mql =
        (stage !== 'Discovery' && stage !== 'Closed Lost') ||
        ['Contacted', 'Demo Scheduled', 'Prospect (Meeting/Demo done)', 'Opportunity', 'Nurture'].includes(status);

      return {
        id: l.id,
        company,
        member,
        ownerId: l.owner_id,
        stage,
        status,
        solution,
        source,
        created,
        createdYmd,
        next,
        nextYmd,
        overdue,
        engaged,
        demoScheduled,
        demoDone,
        mql
      };
    });
  }, [leads, profileMap, todayDate]);

  const currentMonthKey = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}`;

  const filterOptions = useMemo(() => {
    const companies = Array.from(new Set(allDeals.map(d => d.company))).sort((a, b) => a.localeCompare(b));
    const members = Array.from(new Set(allDeals.map(d => d.member))).sort((a, b) => a.localeCompare(b));
    const stages = STAGE_ORDER.filter(st => allDeals.some(d => d.stage === st));
    const solutions = Array.from(new Set(allDeals.map(d => d.solution))).sort((a, b) => a.localeCompare(b));
    const monthSet = new Set(allDeals.map(d => d.createdYmd.slice(0, 7)).filter(m => /^\d{4}-\d{2}$/.test(m)));
    monthSet.add(currentMonthKey);
    const months = Array.from(monthSet).sort().reverse();
    return { companies, members, stages, solutions, months };
  }, [allDeals, currentMonthKey]);

  const getFilteredRows = useCallback(
    (skip?: 'period' | 'company' | 'member' | 'stage' | 'solution' | 'source') => {
      const cutoff = skip === 'period' ? null : startOfPeriod(period, todayDate);
      return allDeals.filter(d => {
        if (skip !== 'period') {
          if (monthFilter) {
            if (d.createdYmd.slice(0, 7) !== monthFilter) return false;
          } else if (cutoff && d.created < cutoff) {
            return false;
          }
        }
        if (skip !== 'company' && companyFilter && d.company !== companyFilter) return false;
        if (skip !== 'member' && memberFilter && d.member !== memberFilter) return false;
        if (skip !== 'stage' && stageFilter && d.stage !== stageFilter) return false;
        if (skip !== 'solution' && solutionFilter && d.solution !== solutionFilter) return false;
        if (skip !== 'source' && sourceFilter && d.source !== sourceFilter) return false;
        return true;
      });
    },
    [allDeals, period, monthFilter, todayDate, companyFilter, memberFilter, stageFilter, solutionFilter, sourceFilter]
  );

  const rows = useMemo(() => getFilteredRows(), [getFilteredRows]);
  const rowsAllMonths = useMemo(() => getFilteredRows('period'), [getFilteredRows]);
  const rowsForMembers = useMemo(() => getFilteredRows('member'), [getFilteredRows]);
  const rowsForCompanies = useMemo(() => getFilteredRows('company'), [getFilteredRows]);
  const rowsForMatrix = useMemo(() => getFilteredRows('stage'), [getFilteredRows]);

  // Core KPIs
  const kpiStats = useMemo(() => {
    const open = rows.filter(d => OPEN_STAGES.has(d.stage));
    const won = rows.filter(d => WON_STAGES.has(d.stage));
    const lost = rows.filter(d => d.stage === 'Closed Lost');
    const overdue = open.filter(d => d.overdue);
    const closedTotal = won.length + lost.length;
    const winRate = closedTotal > 0 ? won.length / closedTotal : 0;

    const byOpenStage = Array.from(OPEN_STAGES)
      .map(s => ({ stage: s, count: open.filter(d => d.stage === s).length }))
      .sort((a, b) => b.count - a.count);

    let activeMonths = 1;
    if (!monthFilter) {
      if (period === 'month' || period === '30') activeMonths = 1;
      else if (period === 'q' || period === '90') activeMonths = 3;
      else if (period === 'fy') {
        activeMonths = Math.max(1, todayDate.getMonth() >= 3 ? todayDate.getMonth() - 2 : todayDate.getMonth() + 10);
      } else if (period === '365') {
        activeMonths = 12;
      } else {
        activeMonths = Math.max(1, new Set(rows.map(d => d.createdYmd.slice(0, 7))).size);
      }
    }

    const activeTarget = Math.max(0, monthlyTarget || 0) * activeMonths;
    const engagedCount = rows.filter(d => d.engaged).length;
    const demoScheduledList = rows.filter(d => d.demoScheduled);
    const demoDoneList = rows.filter(d => d.demoDone);
    const mqlCount = rows.filter(d => d.mql).length;
    const achievementRatio = activeTarget > 0 ? Math.min(1, mqlCount / activeTarget) : 0;
    const isTargetDone = activeTarget > 0 && mqlCount >= activeTarget;
    const targetScopeLabel = monthFilter
      ? formatMonthLabel(monthFilter)
      : activeMonths === 1
      ? formatMonthLabel(currentMonthKey)
      : `${activeMonths} mo`;

    return {
      open,
      won,
      lost,
      overdue,
      winRate,
      topOpenStage: byOpenStage[0] || { stage: 'Discovery', count: 0 },
      activeTarget,
      targetScopeLabel,
      isTargetDone,
      achievementRatio,
      engagedCount,
      demoScheduledCount: demoScheduledList.length,
      demoUpcomingCount: Math.max(0, demoScheduledList.length - demoDoneList.length),
      demoDoneCount: demoDoneList.length,
      mqlCount
    };
  }, [rows, monthlyTarget, period, monthFilter, todayDate, currentMonthKey]);

  const activeScopeLabel = [companyFilter, memberFilter, stageFilter, solutionFilter, sourceFilter]
    .filter(Boolean)
    .join(' · ');

  // Chart container observers
  const [funnelRef, funnelSize] = useContainerSize<HTMLDivElement>();
  const [donutRef, donutSize] = useContainerSize<HTMLDivElement>();
  const [pieRef, pieSize] = useContainerSize<HTMLDivElement>();
  const [membersRef, membersSize] = useContainerSize<HTMLDivElement>();
  const [gaugeRef, gaugeSize] = useContainerSize<HTMLDivElement>();
  const [treeRef, treeSize] = useContainerSize<HTMLDivElement>();
  const [trendRef, trendSize] = useContainerSize<HTMLDivElement>();

  // 1. Funnel data
  const funnelItems = useMemo(() => {
    const reach = FUNNEL_STAGES.map((stage, i) => {
      const reachedCount =
        rows.filter(d => {
          if (d.stage === 'Closed Lost') return i === 0;
          const idx = FUNNEL_STAGES.indexOf(d.stage);
          return idx >= i;
        }).length;
      const nowCount = rows.filter(d => d.stage === stage).length;
      return { stage, reached: reachedCount, now: nowCount };
    });
    return reach;
  }, [rows]);

  // 2. Solution / Brand donut data
  const solutionItems = useMemo(() => {
    const keys = Array.from(new Set(rows.map(d => d.solution))).sort((a, b) => a.localeCompare(b));
    return keys
      .map((label, idx) => {
        const list = rows.filter(d => d.solution === label);
        return {
          label,
          value: list.length,
          note: `${list.length} deals`,
          color: CATEGORICAL_PALETTE[idx % CATEGORICAL_PALETTE.length]
        };
      })
      .filter(d => d.value > 0);
  }, [rows]);

  // 3. Source pie data
  const sourceItems = useMemo(() => {
    const keys = Array.from(new Set(rows.map(d => d.source))).sort((a, b) => a.localeCompare(b));
    return keys
      .map((label, idx) => {
        const list = rows.filter(d => d.source === label);
        const w = list.filter(d => WON_STAGES.has(d.stage)).length;
        const l = list.filter(d => d.stage === 'Closed Lost').length;
        const wr = w + l > 0 ? `${Math.round((w / (w + l)) * 100)}% win` : '—';
        return {
          label,
          value: list.length,
          note: `${list.length} · ${wr}`,
          color: CATEGORICAL_PALETTE[idx % CATEGORICAL_PALETTE.length]
        };
      })
      .sort((a, b) => b.value - a.value)
      .filter(d => d.value > 0);
  }, [rows]);

  // 4. Member stacked bar data
  const memberChartRows = useMemo(() => {
    const names = Array.from(new Set(rowsForMembers.map(d => d.member)));
    return names
      .map(member => {
        const list = rowsForMembers.filter(d => d.member === member);
        const row: Record<string, any> = { member, total: list.length };
        for (const st of STAGE_ORDER) {
          row[st] = list.filter(d => d.stage === st).length;
        }
        return row;
      })
      .filter(d => d.total > 0)
      .sort((a, b) => b.total - a.total);
  }, [rowsForMembers]);

  // 5. Gauge leaderboard
  const memberWinLeaderboard = useMemo(() => {
    const names = Array.from(new Set(rows.map(d => d.member)));
    return names
      .map(member => {
        const w = rows.filter(d => d.member === member && WON_STAGES.has(d.stage)).length;
        const l = rows.filter(d => d.member === member && d.stage === 'Closed Lost').length;
        return { member, won: w, closed: w + l };
      })
      .filter(d => d.closed > 0)
      .sort((a, b) => b.won / b.closed - a.won / a.closed);
  }, [rows]);

  // 6. Treemap layout
  const treemapLeaves = useMemo((): { leaves: d3.HierarchyRectangularNode<any>[]; maxVal: number } => {
    if (!treeSize.width || !treeSize.height) return { leaves: [], maxVal: 1 };
    const names = Array.from(new Set(rowsForCompanies.map(d => d.company)));
    const children = names
      .map(company => {
        const list = rowsForCompanies.filter(d => d.company === company);
        return {
          company,
          value: list.length,
          open: list.filter(d => OPEN_STAGES.has(d.stage)).length,
          won: list.filter(d => WON_STAGES.has(d.stage)).length
        };
      })
      .filter(d => d.value > 0);

    if (children.length === 0) return { leaves: [], maxVal: 1 };

    const root = d3
      .hierarchy<any>({ children })
      .sum(d => d.value || 0)
      .sort((a, b) => (b.value || 0) - (a.value || 0));

    const laidOut = d3.treemap<any>().size([treeSize.width, treeSize.height]).paddingInner(4).round(true)(root);
    const maxVal = d3.max(children, d => d.value) || 1;
    return { leaves: laidOut.leaves(), maxVal };
  }, [rowsForCompanies, treeSize.width, treeSize.height]);

  // 7. Monthly trend (12 months) & Monthly MQL target tracker (across all months)
  const monthlyTrend = useMemo(() => {
    const months = d3.range(12).map(i => new Date(todayDate.getFullYear(), todayDate.getMonth() - 11 + i, 1));
    return months.map((m, i) => {
      const nextMonth = months[i + 1] || new Date(todayDate.getFullYear(), todayDate.getMonth() + 1, 1);
      const createdInMonth = rowsAllMonths.filter(d => d.created >= m && d.created < nextMonth);
      return {
        month: m,
        created: createdInMonth.length,
        won: createdInMonth.filter(d => WON_STAGES.has(d.stage)).length
      };
    });
  }, [rowsAllMonths, todayDate]);

  const monthlyTrackRows = useMemo(() => {
    const map = new Map<string, { total: number; engaged: number; mql: number; won: number }>();
    map.set(currentMonthKey, { total: 0, engaged: 0, mql: 0, won: 0 });
    for (const d of rowsAllMonths) {
      const key = d.createdYmd.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(key)) continue;
      const cur = map.get(key) || { total: 0, engaged: 0, mql: 0, won: 0 };
      cur.total += 1;
      if (d.engaged) cur.engaged += 1;
      if (d.mql) cur.mql += 1;
      if (WON_STAGES.has(d.stage)) cur.won += 1;
      map.set(key, cur);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([monthKey, stats]) => {
        const target = Math.max(0, monthlyTarget || 0);
        const pct = target > 0 ? Math.round((stats.mql / target) * 100) : 0;
        const done = target > 0 && stats.mql >= target;
        return {
          monthKey,
          label: formatMonthLabel(monthKey),
          isCurrent: monthKey === currentMonthKey,
          ...stats,
          target,
          pct,
          done
        };
      });
  }, [rowsAllMonths, monthlyTarget, currentMonthKey]);

  // 8. Heatmap matrix
  const heatmapData = useMemo(() => {
    const members = Array.from(new Set(rowsForMatrix.map(d => d.member))).sort((a, b) => a.localeCompare(b));
    let maxCell = 1;
    const counts = new Map<string, number>();
    for (const m of members) {
      for (const s of STAGE_ORDER) {
        const c = rowsForMatrix.filter(d => d.member === m && d.stage === s).length;
        counts.set(`${m}__${s}`, c);
        if (c > maxCell) maxCell = c;
      }
    }
    return { members, counts, maxCell };
  }, [rowsForMatrix]);

  // 9. Follow-ups due in next 7 days + overdue
  const followupSummary = useMemo(() => {
    const weekAhead = new Date(todayDate.getTime() + 7 * DAY_MS);
    const openWithNext = kpiStats.open.filter(d => d.next !== null);
    const dueNext7 = openWithNext.filter(d => d.next! >= todayDate && d.next! <= weekAhead).length;
    const dueList = openWithNext
      .filter(d => d.overdue || d.next! <= weekAhead)
      .sort((a, b) => a.next!.getTime() - b.next!.getTime())
      .slice(0, 12);
    return { dueNext7, dueList };
  }, [kpiStats.open, todayDate]);

  // 10. Searchable & sortable deals table
  const sortedDeals = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    const list = rows.filter(
      d =>
        !needle ||
        `${d.company} ${d.member} ${d.solution} ${d.source} ${d.stage} ${d.status}`
          .toLowerCase()
          .includes(needle)
    );
    return [...list].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (av instanceof Date && bv instanceof Date) {
        return (av.getTime() - bv.getTime()) * sortDir;
      }
      return String(av).localeCompare(String(bv)) * sortDir;
    });
  }, [rows, searchQuery, sortKey, sortDir]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(prev => (prev === 1 ? -1 : 1));
    } else {
      setSortKey(key);
      setSortDir(-1);
    }
  };

  // Helper to build pie/donut arcs
  const buildArcs = (items: { label: string; value: number; note: string; color: string }[], width: number, height: number, innerRatio: number) => {
    const r = Math.max(10, Math.min(width, height) / 2 - 6);
    const total = d3.sum(items, d => d.value) || 1;
    const pie = d3.pie<typeof items[number]>().sort(null).value(d => d.value).padAngle(0.014)(items);
    const arcGen = d3.arc<d3.PieArcDatum<typeof items[number]>>().innerRadius(r * innerRatio).outerRadius(r).cornerRadius(4);
    return { pie, arcGen, total, r };
  };

  return (
    <div className="exec-wrap">
      {/* Executive Control Header Band */}
      <section className="exec-panel">
        <div className="exec-top-row">
          <div>
            <div className="exec-eyebrow">
              <span>Tecnoprism Sales · Executive Control Room</span>
              <span className="exec-readonly-pill">C-Level Read-Only View</span>
              {lastSyncedAt && (
                <span className="exec-sync-note">
                  Synced {new Date(lastSyncedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <h1 className="exec-headline">
              {loading
                ? 'Loading live sales pipeline…'
                : rows.length > 0
                ? `${kpiStats.open.length} open deals — highest concentration at ${kpiStats.topOpenStage.stage} (${kpiStats.topOpenStage.count})`
                : 'No deals match the selected filters'}
            </h1>
            <p className="exec-subline">
              {monthFilter ? formatMonthLabel(monthFilter) : PERIOD_LABELS[period]}
              {activeScopeLabel ? ` · ${activeScopeLabel}` : ''}
              {` · ${rows.length} total leads`}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button type="button" className="btn" onClick={loadData} disabled={loading}>
              {loading ? 'Refreshing…' : '↻ Refresh data'}
            </button>
            <button type="button" className="btn" onClick={resetFilters}>
              Reset filters
            </button>
          </div>
        </div>

        {error && (
          <div className="alert" role="alert" style={{ marginTop: 12, marginBottom: 0 }}>
            {error}
          </div>
        )}

        <div className="exec-filters">
          <label className="exec-filter-field">
            <span>Period</span>
            <select
              value={period}
              onChange={e => {
                setPeriod(e.target.value as PeriodKey);
                setMonthFilter('');
              }}
            >
              <option value="month">This month ({formatMonthLabel(currentMonthKey)})</option>
              <option value="30">Last 30 days</option>
              <option value="q">This quarter</option>
              <option value="90">Last 90 days</option>
              <option value="fy">This FY (from 1 Apr)</option>
              <option value="365">Last 12 months</option>
              <option value="all">All time</option>
            </select>
          </label>
          <label className="exec-filter-field">
            <span>Track Month</span>
            <select value={monthFilter} onChange={e => setMonthFilter(e.target.value)}>
              <option value="">All (use Period)</option>
              {filterOptions.months.map(ym => (
                <option key={ym} value={ym}>{formatMonthLabel(ym)}</option>
              ))}
            </select>
          </label>
          <label className="exec-filter-field">
            <span>Company</span>
            <select value={companyFilter} onChange={e => setCompanyFilter(e.target.value)}>
              <option value="">All companies</option>
              {filterOptions.companies.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="exec-filter-field">
            <span>Member</span>
            <select value={memberFilter} onChange={e => setMemberFilter(e.target.value)}>
              <option value="">All members</option>
              {filterOptions.members.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="exec-filter-field">
            <span>Stage</span>
            <select value={stageFilter} onChange={e => setStageFilter(e.target.value)}>
              <option value="">All stages</option>
              {filterOptions.stages.map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="exec-filter-field">
            <span>Solution / Brand</span>
            <select value={solutionFilter} onChange={e => setSolutionFilter(e.target.value)}>
              <option value="">All solutions</option>
              {filterOptions.solutions.map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="exec-filter-field target-input">
            <span>MQL target / month</span>
            <input
              type="number"
              min={0}
              step={5}
              value={monthlyTarget}
              onChange={e => updateMonthlyTarget(Number(e.target.value) || 0)}
            />
          </label>
        </div>
      </section>

      {/* Primary Hero KPI Strip */}
      <section className="exec-kpis">
        <div className="exec-card exec-kpi hero">
          <div className="exec-kpi-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <span>Target ({kpiStats.targetScopeLabel})</span>
            {kpiStats.isTargetDone && (
              <span style={{ fontSize: 10.5, fontWeight: 700, background: '#DCFCE7', color: '#15803D', padding: '1px 7px', borderRadius: 999 }}>
                Done ✓
              </span>
            )}
          </div>
          <div className="exec-kpi-val num">{kpiStats.activeTarget}</div>
          <div className="exec-kpi-sub">
            {kpiStats.mqlCount} MQL · {pctText(kpiStats.mqlCount, kpiStats.activeTarget)}
          </div>
          <div className="exec-bar">
            <i style={{ width: `${Math.round(kpiStats.achievementRatio * 100)}%` }} />
          </div>
        </div>

        <div className="exec-card exec-kpi hero">
          <div className="exec-kpi-label">Total Leads</div>
          <div className="exec-kpi-val num">{rows.length}</div>
          <div className="exec-kpi-sub">created in period</div>
        </div>

        <div className="exec-card exec-kpi hero">
          <div className="exec-kpi-label">Leads Engaged</div>
          <div className="exec-kpi-val num">{kpiStats.engagedCount}</div>
          <div className="exec-kpi-sub">{pctText(kpiStats.engagedCount, rows.length)} of total leads</div>
        </div>

        <div className="exec-card exec-kpi hero">
          <div className="exec-kpi-label">Demo Scheduled</div>
          <div className="exec-kpi-val num">{kpiStats.demoScheduledCount}</div>
          <div className="exec-kpi-sub">{kpiStats.demoUpcomingCount} upcoming / active</div>
        </div>

        <div className="exec-card exec-kpi hero">
          <div className="exec-kpi-label">Demo Done</div>
          <div className="exec-kpi-val num">{kpiStats.demoDoneCount}</div>
          <div className="exec-kpi-sub">{pctText(kpiStats.demoDoneCount, kpiStats.demoScheduledCount)} of scheduled</div>
        </div>

        <div className="exec-card exec-kpi hero">
          <div className="exec-kpi-label">Qualified (MQL)</div>
          <div className="exec-kpi-val num">{kpiStats.mqlCount}</div>
          <div className="exec-kpi-sub">{pctText(kpiStats.mqlCount, rows.length)} of total leads</div>
        </div>
      </section>

      {/* Row 1: Stage Funnel + Solution Donut + Lead Source Pie */}
      <section className="exec-g3">
        {/* Stage Funnel */}
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Stage funnel</h2>
            <span className="exec-sub">Deals reaching each stage · click to filter</span>
          </div>
          <div className="exec-fig" ref={funnelRef} style={{ height: 295 }}>
            {funnelSize.width > 0 && (
              <svg width={funnelSize.width} height={funnelSize.height}>
                {(() => {
                  const W = funnelSize.width;
                  const H = funnelSize.height;
                  const count = funnelItems.length;
                  const gap = 4;
                  const rh = (H - gap * (count - 1)) / count;
                  const cx = W / 2 + 12;
                  const maxW = Math.max(80, W * 0.56);
                  const mx = Math.max(1, funnelItems[0]?.reached || 1);

                  return funnelItems.map((r, i) => {
                    const nextReached = funnelItems[i + 1]?.reached ?? r.reached * 0.85;
                    const w1 = Math.max(28, (r.reached / mx) * maxW);
                    const w2 = Math.max(28, (nextReached / mx) * maxW);
                    const y = i * (rh + gap);
                    const prevReached = i > 0 ? Math.max(1, funnelItems[i - 1].reached) : Math.max(1, r.reached);
                    const convText = i === 0 ? 'all deals' : `${Math.round((r.reached / prevReached) * 100)}% of prev`;
                    const dimmed = Boolean(stageFilter && stageFilter !== r.stage);

                    return (
                      <g key={r.stage}>
                        <path
                          className="exec-clk"
                          d={`M${cx - w1 / 2},${y} L${cx + w1 / 2},${y} L${cx + w2 / 2},${y + rh} L${cx - w2 / 2},${y + rh} Z`}
                          fill={STAGE_HEX[r.stage] || '#64748B'}
                          opacity={dimmed ? 0.3 : 1}
                          onClick={() => toggleFilter('stage', r.stage)}
                          onPointerMove={e =>
                            showTip(e, r.stage, [
                              `Reached: ${r.reached} deals (${convText})`,
                              `Currently at stage: ${r.now} deals`
                            ])
                          }
                          onPointerLeave={hideTip}
                        />
                        <text
                          x={cx}
                          y={y + rh / 2 + 4}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={700}
                          fill="#FFFFFF"
                          style={{ pointerEvents: 'none' }}
                        >
                          {r.reached}
                        </text>
                        <text
                          x={2}
                          y={y + rh / 2 + 4}
                          fontSize={11.5}
                          fontWeight={600}
                          fill="#334155"
                        >
                          {r.stage}
                        </text>
                        {i > 0 && (
                          <text
                            x={W - 4}
                            y={y + rh / 2 + 4}
                            textAnchor="end"
                            fontSize={11}
                            fill="#64748B"
                          >
                            {Math.round((r.reached / prevReached) * 100)}%
                          </text>
                        )}
                      </g>
                    );
                  });
                })()}
              </svg>
            )}
          </div>
          <div className="exec-sub" style={{ marginTop: 8 }}>
            Closed Lost: {kpiStats.lost.length} deals · Right column = stage-to-stage progression
          </div>
        </div>

        {/* Solution / Brand Donut */}
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Solution-wise deals</h2>
            <span className="exec-sub">Brand / portfolio share</span>
          </div>
          <div className="exec-fig sm" ref={donutRef}>
            {donutSize.width > 0 && solutionItems.length > 0 && (
              <svg width={donutSize.width} height={donutSize.height}>
                {(() => {
                  const { pie, arcGen, total } = buildArcs(solutionItems, donutSize.width, donutSize.height, 0.6);
                  return (
                    <g transform={`translate(${donutSize.width / 2},${donutSize.height / 2})`}>
                      {pie.map(p => (
                        <path
                          key={p.data.label}
                          className="exec-clk"
                          d={arcGen(p) || ''}
                          fill={p.data.color}
                          stroke="#FFFFFF"
                          strokeWidth={2}
                          opacity={solutionFilter && solutionFilter !== p.data.label ? 0.35 : 1}
                          onClick={() => toggleFilter('solution', p.data.label)}
                          onPointerMove={e =>
                            showTip(e, p.data.label, [
                              p.data.note,
                              `${Math.round((p.data.value / total) * 100)}% share`
                            ])
                          }
                          onPointerLeave={hideTip}
                        />
                      ))}
                      {pie.map(p => {
                        if (p.endAngle - p.startAngle <= 0.38) return null;
                        const [cx, cy] = arcGen.centroid(p);
                        return (
                          <text
                            key={`${p.data.label}-pct`}
                            x={cx}
                            y={cy + 4}
                            textAnchor="middle"
                            fontSize={11}
                            fontWeight={700}
                            fill="#FFFFFF"
                            style={{ pointerEvents: 'none' }}
                          >
                            {Math.round((p.data.value / total) * 100)}%
                          </text>
                        );
                      })}
                      <text x={0} y={-2} textAnchor="middle" fontSize={20} fontWeight={800} fill="#0F172A">
                        {rows.length}
                      </text>
                      <text x={0} y={16} textAnchor="middle" fontSize={11} fill="#64748B">
                        total deals
                      </text>
                    </g>
                  );
                })()}
              </svg>
            )}
          </div>
          <div className="exec-lgl">
            {solutionItems.length === 0 ? (
              <span className="exec-sub">No deals in this view.</span>
            ) : (
              solutionItems.map(item => (
                <div
                  key={item.label}
                  className={solutionFilter === item.label ? 'on' : ''}
                  onClick={() => toggleFilter('solution', item.label)}
                >
                  <i style={{ background: item.color }} />
                  <span>{item.label}</span>
                  <span className="num exec-sub">{item.note}</span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Lead Source Pie */}
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Lead source</h2>
            <span className="exec-sub">Origin & win rate · click to filter</span>
          </div>
          <div className="exec-fig sm" ref={pieRef}>
            {pieSize.width > 0 && sourceItems.length > 0 && (
              <svg width={pieSize.width} height={pieSize.height}>
                {(() => {
                  const { pie, arcGen, total } = buildArcs(sourceItems, pieSize.width, pieSize.height, 0);
                  return (
                    <g transform={`translate(${pieSize.width / 2},${pieSize.height / 2})`}>
                      {pie.map(p => (
                        <path
                          key={p.data.label}
                          className="exec-clk"
                          d={arcGen(p) || ''}
                          fill={p.data.color}
                          stroke="#FFFFFF"
                          strokeWidth={2}
                          opacity={sourceFilter && sourceFilter !== p.data.label ? 0.35 : 1}
                          onClick={() => toggleFilter('source', p.data.label)}
                          onPointerMove={e =>
                            showTip(e, p.data.label, [
                              p.data.note,
                              `${Math.round((p.data.value / total) * 100)}% share`
                            ])
                          }
                          onPointerLeave={hideTip}
                        />
                      ))}
                      {pie.map(p => {
                        if (p.endAngle - p.startAngle <= 0.4) return null;
                        const [cx, cy] = arcGen.centroid(p);
                        return (
                          <text
                            key={`${p.data.label}-pct`}
                            x={cx}
                            y={cy + 4}
                            textAnchor="middle"
                            fontSize={11}
                            fontWeight={700}
                            fill="#FFFFFF"
                            style={{ pointerEvents: 'none' }}
                          >
                            {Math.round((p.data.value / total) * 100)}%
                          </text>
                        );
                      })}
                    </g>
                  );
                })()}
              </svg>
            )}
          </div>
          <div className="exec-lgl" style={{ maxHeight: 130, overflowY: 'auto' }}>
            {sourceItems.length === 0 ? (
              <span className="exec-sub">No deals in this view.</span>
            ) : (
              sourceItems.map(item => (
                <div
                  key={item.label}
                  className={sourceFilter === item.label ? 'on' : ''}
                  onClick={() => toggleFilter('source', item.label)}
                >
                  <i style={{ background: item.color }} />
                  <span>{item.label}</span>
                  <span className="num exec-sub">{item.note}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Row 2: Member-wise Stacked Columns + Win Rate Gauge */}
      <section className="exec-g2">
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Member-wise deals by stage</h2>
            <span className="exec-sub">Stacked columns · click to filter</span>
          </div>
          <div className="exec-fig" ref={membersRef} style={{ height: 280 }}>
            {membersSize.width > 0 && memberChartRows.length > 0 && (
              <svg width={membersSize.width} height={membersSize.height}>
                {(() => {
                  const p = { l: 34, r: 8, t: 16, b: 36 };
                  const iw = Math.max(40, membersSize.width - p.l - p.r);
                  const ih = Math.max(40, membersSize.height - p.t - p.b);
                  const x = d3
                    .scaleBand()
                    .domain(memberChartRows.map(d => d.member))
                    .range([0, iw])
                    .padding(0.28);
                  const maxTotal = d3.max(memberChartRows, d => d.total) || 4;
                  const y = d3.scaleLinear().domain([0, Math.max(4, maxTotal)]).nice().range([ih, 0]);
                  const stacked = d3.stack<Record<string, any>>().keys(STAGE_ORDER)(memberChartRows);

                  return (
                    <g transform={`translate(${p.l},${p.t})`}>
                      {y.ticks(4).map(t => (
                        <g key={t}>
                          <line x1={0} x2={iw} y1={y(t)} y2={y(t)} stroke="#E2E8F0" />
                          <text x={-8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#64748B">
                            {t}
                          </text>
                        </g>
                      ))}
                      {stacked.map(layer =>
                        layer.map(seg => {
                          const h = y(seg[0]) - y(seg[1]);
                          if (h <= 0) return null;
                          const mName = String(seg.data.member);
                          const count = Number(seg.data[layer.key] || 0);
                          return (
                            <rect
                              key={`${layer.key}-${mName}`}
                              className="exec-clk"
                              x={x(mName) ?? 0}
                              y={y(seg[1])}
                              width={x.bandwidth()}
                              height={Math.max(1, h - 1.5)}
                              rx={2}
                              fill={STAGE_HEX[layer.key] || '#64748B'}
                              opacity={memberFilter && memberFilter !== mName ? 0.35 : 1}
                              onClick={() => toggleFilter('member', mName)}
                              onPointerMove={e =>
                                showTip(e, mName, [
                                  `${layer.key}: ${count} deals`,
                                  `Total: ${seg.data.total} deals`
                                ])
                              }
                              onPointerLeave={hideTip}
                            />
                          );
                        })
                      )}
                      {memberChartRows.map(d => {
                        const cx = (x(d.member) ?? 0) + x.bandwidth() / 2;
                        const shortLabel =
                          membersSize.width < 560
                            ? d.member.split(' ')[0].slice(0, 7)
                            : d.member.split(' ')[0];
                        return (
                          <g key={`lbl-${d.member}`}>
                            <text
                              x={cx}
                              y={y(d.total) - 5}
                              textAnchor="middle"
                              fontSize={11}
                              fontWeight={700}
                              fill="#0F172A"
                            >
                              {d.total}
                            </text>
                            <text
                              x={cx}
                              y={ih + 18}
                              textAnchor="middle"
                              fontSize={11.5}
                              fill="#64748B"
                            >
                              {shortLabel}
                            </text>
                          </g>
                        );
                      })}
                    </g>
                  );
                })()}
              </svg>
            )}
            {memberChartRows.length === 0 && !loading && (
              <div className="exec-empty">No member deals in this view.</div>
            )}
          </div>
          <div className="exec-legend">
            {STAGE_ORDER.map(st => (
              <span key={st}>
                <i style={{ background: STAGE_HEX[st] }} />
                {st}
              </span>
            ))}
          </div>
        </div>

        {/* Win Rate Gauge */}
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Win rate</h2>
            <span className="exec-sub">Won ÷ (won + lost)</span>
          </div>
          <div className="exec-fig sm" ref={gaugeRef}>
            {gaugeSize.width > 0 && (
              <svg width={gaugeSize.width} height={gaugeSize.height}>
                {(() => {
                  const W = gaugeSize.width;
                  const H = gaugeSize.height;
                  const closed = kpiStats.won.length + kpiStats.lost.length;
                  const val = closed > 0 ? kpiStats.won.length / closed : 0;
                  const r = Math.max(40, Math.min(W / 2 - 10, H - 36));
                  const cx = W / 2;
                  const cy = r + 14;
                  const arc = d3.arc<any>().innerRadius(r * 0.72).outerRadius(r).cornerRadius(5);
                  const bgPath = arc({ startAngle: -Math.PI / 2, endAngle: Math.PI / 2 }) || '';
                  const fgPath = arc({ startAngle: -Math.PI / 2, endAngle: -Math.PI / 2 + Math.PI * val }) || '';

                  return (
                    <g transform={`translate(${cx},${cy})`}>
                      <path d={bgPath} fill="#E2E8F0" />
                      <path
                        d={fgPath}
                        fill="#10B981"
                        onPointerMove={e =>
                          showTip(e, 'Closed Deal Conversion', [
                            `${kpiStats.won.length} won · ${kpiStats.lost.length} lost`
                          ])
                        }
                        onPointerLeave={hideTip}
                      />
                      <text x={0} y={-8} textAnchor="middle" fontSize={32} fontWeight={800} fill="#0F172A">
                        {closed > 0 ? `${Math.round(val * 100)}%` : '—'}
                      </text>
                      <text x={-r * 0.86} y={18} textAnchor="middle" fontSize={11} fill="#64748B">
                        0%
                      </text>
                      <text x={r * 0.86} y={18} textAnchor="middle" fontSize={11} fill="#64748B">
                        100%
                      </text>
                    </g>
                  );
                })()}
              </svg>
            )}
          </div>
          <div className="exec-lgl">
            {memberWinLeaderboard.length === 0 ? (
              <span className="exec-sub">No closed deals in this view.</span>
            ) : (
              memberWinLeaderboard.map(d => (
                <div
                  key={d.member}
                  className={memberFilter === d.member ? 'on' : ''}
                  onClick={() => toggleFilter('member', d.member)}
                >
                  <i style={{ background: '#10B981', opacity: 0.35 + 0.65 * (d.won / d.closed) }} />
                  <span>{d.member}</span>
                  <span className="num exec-sub">
                    {Math.round((d.won / d.closed) * 100)}% · {d.won}/{d.closed}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Row 3: Company-wise Treemap + Monthly Area Trend */}
      <section className="exec-g2 even">
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Company-wise deals</h2>
            <span className="exec-sub">Treemap · size = number of deals</span>
          </div>
          <div className="exec-fig" ref={treeRef} style={{ height: 280 }}>
            {treeSize.width > 0 && treemapLeaves.leaves.length > 0 && (
              <svg width={treeSize.width} height={treeSize.height}>
                {treemapLeaves.leaves.map(leaf => {
                  const d = leaf.data as { company: string; value: number; open: number; won: number };
                  const w = Math.max(0, leaf.x1 - leaf.x0);
                  const h = Math.max(0, leaf.y1 - leaf.y0);
                  const ratio = d.value / treemapLeaves.maxVal;
                  const fillColor = d3.interpolateRgb('#FFF0E5', '#FF6B00')(0.25 + ratio * 0.75);
                  const darkText = ratio < 0.42;

                  return (
                    <g
                      key={d.company}
                      className="exec-clk"
                      opacity={companyFilter && companyFilter !== d.company ? 0.35 : 1}
                      onClick={() => toggleFilter('company', d.company)}
                      onPointerMove={e =>
                        showTip(e, d.company, [
                          `${d.value} deals`,
                          `Open ${d.open} · Won ${d.won}`
                        ])
                      }
                      onPointerLeave={hideTip}
                    >
                      <rect
                        x={leaf.x0}
                        y={leaf.y0}
                        width={w}
                        height={h}
                        rx={6}
                        fill={fillColor}
                        stroke="#FFFFFF"
                        strokeWidth={1}
                      />
                      {w > 72 && h > 36 && (
                        <>
                          <text
                            x={leaf.x0 + 8}
                            y={leaf.y0 + 18}
                            fontSize={12}
                            fontWeight={700}
                            fill={darkText ? '#0F172A' : '#FFFFFF'}
                          >
                            {d.company.length * 7 > w - 14 ? `${d.company.slice(0, Math.max(4, Math.floor((w - 20) / 7)))}…` : d.company}
                          </text>
                          <text
                            x={leaf.x0 + 8}
                            y={leaf.y0 + 34}
                            fontSize={11}
                            fill={darkText ? '#64748B' : 'rgba(255,255,255,0.9)'}
                          >
                            {d.value} deals
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}
            {treemapLeaves.leaves.length === 0 && !loading && (
              <div className="exec-empty">No company deals in this view.</div>
            )}
          </div>
        </div>

        {/* Monthly Trend */}
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Monthly trend</h2>
            <span className="exec-sub">Last 12 months · deals created vs won</span>
          </div>
          <div className="exec-fig" ref={trendRef} style={{ height: 280 }}>
            {trendSize.width > 0 && (
              <svg width={trendSize.width} height={trendSize.height}>
                {(() => {
                  const p = { l: 34, r: 14, t: 14, b: 30 };
                  const iw = Math.max(40, trendSize.width - p.l - p.r);
                  const ih = Math.max(40, trendSize.height - p.t - p.b);
                  const x = d3.scalePoint<number>().domain(d3.range(12)).range([0, iw]);
                  const maxY = Math.max(6, d3.max(monthlyTrend, d => d.created) || 6);
                  const y = d3.scaleLinear().domain([0, maxY]).nice().range([ih, 0]);

                  const createdArea = d3
                    .area<typeof monthlyTrend[number]>()
                    .x((_, i) => x(i) ?? 0)
                    .y0(ih)
                    .y1(d => y(d.created))
                    .curve(d3.curveMonotoneX)(monthlyTrend);
                  const createdLine = d3
                    .line<typeof monthlyTrend[number]>()
                    .x((_, i) => x(i) ?? 0)
                    .y(d => y(d.created))
                    .curve(d3.curveMonotoneX)(monthlyTrend);

                  const wonArea = d3
                    .area<typeof monthlyTrend[number]>()
                    .x((_, i) => x(i) ?? 0)
                    .y0(ih)
                    .y1(d => y(d.won))
                    .curve(d3.curveMonotoneX)(monthlyTrend);
                  const wonLine = d3
                    .line<typeof monthlyTrend[number]>()
                    .x((_, i) => x(i) ?? 0)
                    .y(d => y(d.won))
                    .curve(d3.curveMonotoneX)(monthlyTrend);

                  const activeHover = trendHoverIndex !== null ? monthlyTrend[trendHoverIndex] : null;
                  const activeX = trendHoverIndex !== null ? x(trendHoverIndex) ?? 0 : 0;

                  return (
                    <g transform={`translate(${p.l},${p.t})`}>
                      {y.ticks(4).map(t => (
                        <g key={t}>
                          <line x1={0} x2={iw} y1={y(t)} y2={y(t)} stroke="#E2E8F0" />
                          <text x={-8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#64748B">
                            {t}
                          </text>
                        </g>
                      ))}
                      {monthlyTrend.map((d, i) =>
                        trendSize.width >= 520 || i % 3 === 0 || i === 11 ? (
                          <text
                            key={d.month.toISOString()}
                            x={x(i) ?? 0}
                            y={ih + 18}
                            textAnchor="middle"
                            fontSize={11}
                            fill="#64748B"
                          >
                            {d.month.toLocaleDateString('en-IN', { month: 'short' })}
                          </text>
                        ) : null
                      )}
                      {createdArea && <path d={createdArea} fill="#FF6B00" opacity={0.16} />}
                      {createdLine && <path d={createdLine} fill="none" stroke="#FF6B00" strokeWidth={2.5} />}
                      {wonArea && <path d={wonArea} fill="#10B981" opacity={0.22} />}
                      {wonLine && <path d={wonLine} fill="none" stroke="#10B981" strokeWidth={2.5} />}

                      {activeHover && (
                        <>
                          <line
                            x1={activeX}
                            x2={activeX}
                            y1={0}
                            y2={ih}
                            stroke="#64748B"
                            strokeDasharray="3 3"
                          />
                          <circle cx={activeX} cy={y(activeHover.created)} r={4.5} fill="#FF6B00" stroke="#FFFFFF" strokeWidth={2} />
                          <circle cx={activeX} cy={y(activeHover.won)} r={4.5} fill="#10B981" stroke="#FFFFFF" strokeWidth={2} />
                        </>
                      )}

                      <rect
                        width={iw}
                        height={ih}
                        fill="transparent"
                        onPointerMove={e => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const idx = Math.max(0, Math.min(11, Math.round(((e.clientX - rect.left) / Math.max(1, iw)) * 11)));
                          setTrendHoverIndex(idx);
                          const pt = monthlyTrend[idx];
                          showTip(
                            e,
                            pt.month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
                            [`Deals created: ${pt.created}`, `Of those, won: ${pt.won}`]
                          );
                        }}
                        onPointerLeave={() => {
                          setTrendHoverIndex(null);
                          hideTip();
                        }}
                      />
                    </g>
                  );
                })()}
              </svg>
            )}
          </div>
          <div className="exec-legend">
            <span><i style={{ background: '#FF6B00' }} />Deals created</span>
            <span><i style={{ background: '#10B981' }} />Deals won</span>
          </div>
        </div>
      </section>

      {/* Row 4: Member × Stage Heatmap + Follow-ups */}
      <section className="exec-g2 even">
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Member × stage heatmap</h2>
            <span className="exec-sub">Click a cell to filter member & stage</span>
          </div>
          <div className="exec-scroll">
            <table className="exec-hm">
              <thead>
                <tr>
                  <th>Member</th>
                  {STAGE_ORDER.map(s => (
                    <th key={s} className="r">{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {heatmapData.members.length === 0 ? (
                  <tr>
                    <td colSpan={STAGE_ORDER.length + 1} className="exec-sub">
                      No data in current filter.
                    </td>
                  </tr>
                ) : (
                  heatmapData.members.map(m => (
                    <tr key={m}>
                      <th>{m}</th>
                      {STAGE_ORDER.map(s => {
                        const cnt = heatmapData.counts.get(`${m}__${s}`) || 0;
                        const ratio = cnt / heatmapData.maxCell;
                        const bg = cnt > 0 ? d3.interpolateRgb('#FFF7ED', '#FF6B00')(0.2 + ratio * 0.8) : 'transparent';
                        const isSelected = memberFilter === m && stageFilter === s;
                        return (
                          <td
                            key={s}
                            style={{
                              background: bg,
                              color: ratio > 0.5 ? '#FFFFFF' : '#0F172A',
                              outline: isSelected ? '2px solid #0F172A' : undefined
                            }}
                            onClick={() => {
                              if (memberFilter === m && stageFilter === s) {
                                setMemberFilter('');
                                setStageFilter('');
                              } else {
                                setMemberFilter(m);
                                setStageFilter(s);
                              }
                            }}
                            onPointerMove={e => showTip(e, m, [`${s}: ${cnt} deals`])}
                            onPointerLeave={hideTip}
                          >
                            {cnt || ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Follow-ups Table */}
        <div className="exec-card">
          <div className="exec-hd">
            <h2>Follow-ups</h2>
            <span className="exec-sub">
              {kpiStats.overdue.length} overdue · {followupSummary.dueNext7} due in 7 days
            </span>
          </div>
          <div className="exec-scroll">
            <table className="exec-table">
              <thead>
                <tr>
                  <th>Due</th>
                  <th>Company</th>
                  <th>Member</th>
                  <th>Stage</th>
                </tr>
              </thead>
              <tbody>
                {followupSummary.dueList.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="exec-sub">No follow-ups due in this view.</td>
                  </tr>
                ) : (
                  followupSummary.dueList.map(d => {
                    const diffDays = d.next ? Math.round((todayDate.getTime() - d.next.getTime()) / DAY_MS) : 0;
                    const late = Boolean(d.overdue && d.next && d.next <= todayDate);
                    return (
                      <tr key={d.id}>
                        <td className={`num ${late ? 'exec-late' : ''}`}>
                          {late
                            ? (diffDays > 0 ? `${diffDays}d late` : 'Due today')
                            : d.nextYmd
                            ? fmtDate(d.nextYmd)
                            : 'Overdue'}
                        </td>
                        <td><strong>{d.company}</strong></td>
                        <td>{d.member}</td>
                        <td>
                          <span
                            className="exec-pill"
                            style={{
                              background: `${STAGE_HEX[d.stage] || '#64748B'}1F`,
                              color: STAGE_HEX[d.stage] || '#334155'
                            }}
                          >
                            {d.stage}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Monthly MQL Target Tracker */}
      <section className="exec-card" style={{ marginBottom: 14 }}>
        <div className="exec-hd">
          <div>
            <h2>Monthly MQL Target Track</h2>
            <span className="exec-sub">
              Progress based on Qualified (MQL) vs monthly target ({monthlyTarget} MQL/month) · click any month to filter
            </span>
          </div>
          {monthFilter && (
            <button type="button" className="btn" style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }} onClick={() => setMonthFilter('')}>
              Show Period View
            </button>
          )}
        </div>
        <div className="exec-scroll">
          <table className="exec-table">
            <thead>
              <tr>
                <th>Month</th>
                <th className="r">Total Leads</th>
                <th className="r">Leads Engaged</th>
                <th className="r">Qualified (MQL)</th>
                <th className="r">Monthly Target</th>
                <th style={{ minWidth: 160 }}>MQL Progress</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {monthlyTrackRows.map(m => {
                const isSelected = monthFilter === m.monthKey || (!monthFilter && period === 'month' && m.isCurrent);
                const barWidth = Math.min(100, m.pct);
                return (
                  <tr
                    key={m.monthKey}
                    style={{ cursor: 'pointer', background: isSelected ? '#FFF7ED' : undefined }}
                    onClick={() => setMonthFilter(prev => (prev === m.monthKey ? '' : m.monthKey))}
                  >
                    <td>
                      <strong>{m.label}</strong>
                      {m.isCurrent && (
                        <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 700, background: '#EFF6FF', color: '#1D4ED8', padding: '1px 7px', borderRadius: 999 }}>
                          Current
                        </span>
                      )}
                    </td>
                    <td className="r num">{m.total}</td>
                    <td className="r num">{m.engaged}</td>
                    <td className="r num"><strong>{m.mql}</strong></td>
                    <td className="r num">{m.target}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div className="exec-bar" style={{ flex: 1, marginTop: 0 }}>
                          <i style={{ width: `${barWidth}%`, background: m.done ? '#10B981' : '#FF6B00' }} />
                        </div>
                        <span className="num" style={{ fontSize: 12, fontWeight: 700, minWidth: 36, textAlign: 'right' }}>
                          {m.pct}%
                        </span>
                      </div>
                    </td>
                    <td>
                      {m.done ? (
                        <span className="exec-pill won">Done ✓</span>
                      ) : (
                        <span className="exec-pill">
                          {Math.max(0, m.target - m.mql)} MQL left
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Deals Read-Only Table */}
      <section className="exec-card" style={{ marginBottom: 32 }}>
        <div className="exec-hd">
          <div>
            <h2>Deals (Read-Only)</h2>
            <span className="exec-sub">
              {sortedDeals.length > 50
                ? `Showing 50 of ${sortedDeals.length} deals — narrow with filters or search`
                : `${sortedDeals.length} deals`}
            </span>
          </div>
          <input
            className="exec-search"
            type="search"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search company, member, solution, source…"
          />
        </div>
        <div className="exec-scroll">
          <table className="exec-table">
            <thead>
              <tr>
                {([
                  ['company', 'Company'],
                  ['member', 'Member'],
                  ['solution', 'Solution'],
                  ['stage', 'Stage'],
                  ['status', 'Status'],
                  ['created', 'Created'],
                  ['next', 'Next follow-up']
                ] as [SortKey, string][]).map(([k, label]) => (
                  <th
                    key={k}
                    className={k === 'created' || k === 'next' ? 'r sortable' : 'sortable'}
                    onClick={() => handleSort(k)}
                  >
                    {label}
                    {sortKey === k ? (sortDir > 0 ? ' ↑' : ' ↓') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedDeals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="exec-sub">No matching deals found.</td>
                </tr>
              ) : (
                sortedDeals.slice(0, 50).map(d => (
                  <tr key={d.id}>
                    <td><strong>{d.company}</strong></td>
                    <td>{d.member}</td>
                    <td>{d.solution}</td>
                    <td>
                      <span
                        className={`exec-pill ${WON_STAGES.has(d.stage) ? 'won' : d.stage === 'Closed Lost' ? 'lost' : ''}`}
                      >
                        {d.stage}
                      </span>
                    </td>
                    <td>{d.status}</td>
                    <td className="r num">{d.createdYmd ? fmtDate(d.createdYmd) : '—'}</td>
                    <td className={`r num ${d.overdue ? 'exec-late' : ''}`}>
                      {d.nextYmd ? fmtDate(d.nextYmd) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Hover Tooltip */}
      {tip.visible && (
        <div className="exec-tip" style={{ left: tip.x, top: tip.y }}>
          <strong>{tip.title}</strong>
          {tip.lines.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      )}
    </div>
  );
}
