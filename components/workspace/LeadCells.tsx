'use client';

import {
  fmtDate,
  getNextDueFollowupDate,
  isPendingFollowup,
  normalizeStageValue,
  normalizeStatusValue,
  stageColor
} from '@/lib/format';
import { sanitizeExternalUrl } from '@/lib/metaHelper';
import type { Lead } from '@/lib/types';

export function LinkedInIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
      <rect width="24" height="24" rx="5" fill="#0A66C2" />
      <path
        fill="#FFFFFF"
        d="M6.94 8.5a1.56 1.56 0 1 1 0-3.12 1.56 1.56 0 0 1 0 3.12ZM5.5 18.5h2.88V9.75H5.5v8.75Zm4.66-8.75h2.76v1.2h.04c.38-.73 1.32-1.5 2.72-1.5 2.91 0 3.45 1.91 3.45 4.4v4.65h-2.88v-4.12c0-.98-.02-2.25-1.37-2.25-1.37 0-1.58 1.07-1.58 2.18v4.19h-2.88V9.75h-.26Z"
      />
    </svg>
  );
}

export function WebsiteIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3.6 9h16.8M3.6 15h16.8" />
      <path d="M12 3a14.5 14.5 0 0 0 0 18 14.5 14.5 0 0 0 0-18Z" />
    </svg>
  );
}

export function OutlookIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
      <rect x="2" y="4" width="20" height="16" rx="3" fill="#0078D4" />
      <path d="M3.5 6.5 12 13l8.5-6.5" fill="none" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function OutlookEmailCell({ email }: { email?: string | null }) {
  const clean = (email || '').trim();
  if (!clean) return <>—</>;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
      <span>{clean}</span>
      <a
        href={`mailto:${encodeURIComponent(clean)}`}
        onClick={e => e.stopPropagation()}
        title={`Compose email to ${clean} in Outlook`}
        aria-label={`Compose email to ${clean} in Outlook`}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 24,
          height: 22,
          borderRadius: 6,
          background: '#EFF6FF',
          border: '1px solid #BFDBFE',
          textDecoration: 'none',
          flexShrink: 0
        }}
      >
        <OutlookIcon size={14} />
      </a>
    </span>
  );
}

export function LeadProfileIcons({ l, hideEmpty = false }: { l: Lead; hideEmpty?: boolean }) {
  const linkedin = sanitizeExternalUrl(l.linkedin_url);
  const website = sanitizeExternalUrl(l.website_url);

  if (!linkedin && !website) {
    return hideEmpty ? null : <span style={{ color: '#94A3B8' }}>—</span>;
  }

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={e => e.stopPropagation()}>
      {linkedin && (
        <a
          href={linkedin}
          target="_blank"
          rel="noopener noreferrer"
          title={`Personal LinkedIn: ${linkedin}`}
          aria-label={`Open LinkedIn profile (${linkedin})`}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 26,
            height: 26,
            borderRadius: 7,
            background: '#EFF6FF',
            border: '1px solid #BFDBFE',
            textDecoration: 'none'
          }}
        >
          <LinkedInIcon size={15} />
        </a>
      )}
      {website && (
        <a
          href={website}
          target="_blank"
          rel="noopener noreferrer"
          title={`Company Website: ${website}`}
          aria-label={`Open website (${website})`}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 26,
            height: 26,
            borderRadius: 7,
            background: '#F0FDFA',
            border: '1px solid #99F6E4',
            color: '#0F766E',
            textDecoration: 'none'
          }}
        >
          <WebsiteIcon size={15} />
        </a>
      )}
    </div>
  );
}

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
