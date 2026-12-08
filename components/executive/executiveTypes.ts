import { STAGES } from '@/lib/constants';

export interface DealRow {
  id: string;
  name: string;
  company: string;
  designation: string;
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

export type PeriodKey = 'month' | '365' | 'fy' | 'q' | '90' | '30' | 'all';
export type SortKey = 'name' | 'company' | 'designation' | 'member' | 'solution' | 'stage' | 'status' | 'created' | 'next';

export interface CompanyDealItem {
  company: string;
  value: number;
  connected: number;
  mql: number;
  open: number;
  won: number;
}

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

export const STAGE_HEX: Record<string, string> = {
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

export const CATEGORICAL_PALETTE = [
  '#FF6B00', // Tecnoprism primary orange
  '#0EA5E9', // sky blue
  '#6366F1', // indigo
  '#10B981', // emerald
  '#EC4899', // pink
  '#D97706', // amber
  '#3B82F6', // blue
  '#8B5CF6'  // violet
];

export const PERIOD_LABELS: Record<PeriodKey, string> = {
  month: 'This month',
  '30': 'Last 30 days',
  q: 'This quarter',
  '90': 'Last 90 days',
  fy: 'This FY (from 1 Apr)',
  '365': 'Last 12 months',
  all: 'All time'
};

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

export function getTodayDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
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

export function pctText(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)}%` : '—';
}
