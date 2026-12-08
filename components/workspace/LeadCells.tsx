'use client';

import {
  fmtDate,
  getNextDueFollowupDate,
  isPendingFollowup,
  normalizeStageValue,
  normalizeStatusValue,
  stageColor
} from '@/lib/format';
import type { Lead } from '@/lib/types';

export function StagePill({ stage }: { stage: string }) {
  const norm = normalizeStageValue(stage);
  return <span className="pill"><span className="dot" style={{ background: stageColor(norm) }} />{norm}</span>;
}

export function statusClass(st: string): string {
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

export function StatusPill({ status }: { status: string }) {
  const norm = normalizeStatusValue(status);
  return <span className={`status ${statusClass(norm)}`}>{norm}</span>;
}

export function FollowUp({ l }: { l: Lead }) {
  const nextDue = getNextDueFollowupDate(l);
  const displayDate = nextDue || l.followup2_date || null;
  const isPending = isPendingFollowup(l);
  if (!displayDate) return <>—</>;
  return <span className={isPending ? 'overdue' : ''}>{fmtDate(displayDate)}{isPending ? ' (pending)' : ''}</span>;
}
