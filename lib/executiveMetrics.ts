import { STAGES } from './constants';
import {
  displayCompany,
  formatMemberName,
  getNextDueFollowupDate,
  isAttendedLead,
  isPendingFollowup,
  normalizeStageValue,
  normalizeStatusValue
} from './format';
import type { Lead, Profile } from './types';

export interface DealRow {
  id: string;
  name: string;
  company: string;
  designation: string;
  member: string;
  ownerId: string;
  medium: string;
  mediums: string[];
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
  contacted: boolean;
  demoScheduled: boolean;
  demoDone: boolean;
  mql: boolean;
}

export type PeriodKey = 'month' | '365' | 'fy' | 'q' | '90' | '30' | 'all';

export interface MonthlyTrackRow {
  monthKey: string;
  label: string;
  isCurrent: boolean;
  total: number;
  engaged: number;
  mql: number;
  won: number;
  target: number;
  pct: number;
  done: boolean;
}

export const DAY_MS = 86400000;
export const STAGE_ORDER = STAGES.map(s => s.key);
export const FUNNEL_STAGES = STAGE_ORDER.filter(k => k !== 'Closed Lost');
export const OPEN_STAGES = new Set(['Discovery', 'Qualified', 'Opportunity', 'Pilot/POC', 'Proposal', 'Value Negotiation']);
export const WON_STAGES = new Set(['Closed Won', 'Client']);

export function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

export function parseYmd(s: string | null | undefined): Date | null {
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

export function startOfPeriod(period: PeriodKey, todayDate: Date): Date | null {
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

export function buildDealRows(
  leads: Lead[],
  profileMap: Map<string, Profile>,
  todayDate: Date
): DealRow[] {
  return leads.map(l => {
    const prof = profileMap.get(l.owner_id);
    const member = formatMemberName(prof, 'Unassigned');
    const companyRaw = displayCompany(l);
    const company = companyRaw === '—' ? 'Unspecified Company' : companyRaw;
    const stage = normalizeStageValue(l.lead_stage);
    const status = normalizeStatusValue(l.lead_status);
    const solution = (l.brand || 'Tecnoprism').trim() || 'Tecnoprism';
    const source = (l.lead_source || 'Other').trim() || 'Other';

    const createdYmd = (l.lead_date || l.created_at || '').slice(0, 10);
    const created = parseYmd(l.lead_date) || parseYmd(l.created_at) || todayDate;

    const nextYmd = OPEN_STAGES.has(stage) ? (getNextDueFollowupDate(l) || '') : '';
    const next = nextYmd ? parseYmd(nextYmd) : null;
    const overdue = OPEN_STAGES.has(stage) && isPendingFollowup(l);

    const stageIdx = STAGE_ORDER.indexOf(stage);
    const engaged = isAttendedLead(l) || stage !== 'Discovery';
    const contacted = status === 'Contacted';
    const demoDone = status === 'Prospect (Meeting/Demo done)' || stageIdx >= STAGE_ORDER.indexOf('Proposal');
    const demoScheduled =
      status === 'Demo Scheduled' || demoDone || stageIdx >= STAGE_ORDER.indexOf('Pilot/POC');
    const mql = status === 'Prospect (Meeting/Demo done)';

    const name = [l.first_name, l.last_name].filter(Boolean).join(' ').trim() || l.email || '—';
    const designation = (l.designation || '').trim() || '—';

    const rawMediums: string[] = [];
    if (l.connect_medium && l.connect_medium.trim()) rawMediums.push(l.connect_medium.trim());
    if (l.followup2_medium && l.followup2_medium.trim()) rawMediums.push(l.followup2_medium.trim());
    if (Array.isArray(l.extra_followups)) {
      for (const ef of l.extra_followups) {
        if (ef?.medium && ef.medium.trim()) rawMediums.push(ef.medium.trim());
      }
    }
    const mediums = Array.from(new Set(rawMediums));
    const medium = rawMediums.length > 0 ? rawMediums[rawMediums.length - 1] : '—';

    return {
      id: l.id,
      name,
      company,
      designation,
      member,
      ownerId: l.owner_id,
      medium,
      mediums,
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
      contacted,
      demoScheduled,
      demoDone,
      mql
    };
  });
}

export function computeKpiStats(
  rows: DealRow[],
  monthlyTarget: number,
  period: PeriodKey,
  monthFilter: string,
  todayDate: Date,
  currentMonthKey: string
) {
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
  const contactedCount = rows.filter(d => d.contacted).length;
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
    contactedCount,
    demoScheduledCount: demoScheduledList.length,
    demoUpcomingCount: Math.max(0, demoScheduledList.length - demoDoneList.length),
    demoDoneCount: demoDoneList.length,
    mqlCount
  };
}

export function buildMonthlyTrackRows(
  rowsAllMonths: DealRow[],
  monthlyTarget: number,
  currentMonthKey: string
): MonthlyTrackRow[] {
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
}
