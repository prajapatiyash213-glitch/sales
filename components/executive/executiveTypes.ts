import type { PeriodKey } from '@/lib/executiveMetrics';

export {
  DAY_MS,
  FUNNEL_STAGES,
  OPEN_STAGES,
  STAGE_ORDER,
  WON_STAGES,
  formatMonthLabel,
  parseYmd,
  startOfPeriod,
  type DealRow,
  type MonthlyTrackRow,
  type PeriodKey
} from '@/lib/executiveMetrics';

export type SortKey = 'name' | 'company' | 'designation' | 'member' | 'medium' | 'solution' | 'stage' | 'status' | 'created' | 'next';

export interface MediumBreakdownItem {
  medium: string;
  value: number;
  connected: number;
  mql: number;
  won: number;
  color: string;
}

export interface CompanyDealItem {
  company: string;
  value: number;
  connected: number;
  mql: number;
  open: number;
  won: number;
}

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

export function getTodayDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function pctText(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)}%` : '—';
}
