import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  deriveStageFromStatus,
  displayCompany,
  fmtDate,
  formatMemberName,
  getNextDueFollowupDate,
  isAttendedLead,
  isPendingFollowup,
  normalizeStageValue,
  normalizeStatusValue,
  safeNext,
  today
} from '../lib/format';
import type { Lead, Profile } from '../lib/types';

function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    email: 'alex@acme.com',
    company: 'Acme Corp',
    brand: 'Tecnoprism',
    owner_id: 'user-1',
    lead_date: '2026-12-01',
    lead_source: 'Apollo',
    lead_stage: 'Discovery',
    connect_date: null,
    comments: null,
    followup2_date: null,
    followup2_comments: null,
    extra_followups: [],
    lead_status: 'New',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides
  };
}

describe('follow-up due logic (getNextDueFollowupDate & isPendingFollowup)', () => {
  it('returns null and not pending when no follow-up date is explicitly set', () => {
    const lead = makeLead({
      connect_date: '2026-12-01',
      lead_status: 'Attempted to Contact',
      followup2_date: null
    });
    assert.equal(getNextDueFollowupDate(lead), null);
    assert.equal(isPendingFollowup(lead), false);
  });

  it('marks overdue/pending when explicit followup2_date is today or earlier and comments are blank', () => {
    const yesterday = addDays(today(), -1);
    const lead = makeLead({
      lead_status: 'Contacted',
      followup2_date: yesterday,
      followup2_comments: ''
    });
    assert.equal(getNextDueFollowupDate(lead), yesterday);
    assert.equal(isPendingFollowup(lead), true);
  });

  it('clears pending status once followup2_comments is filled', () => {
    const yesterday = addDays(today(), -1);
    const lead = makeLead({
      lead_status: 'Contacted',
      followup2_date: yesterday,
      followup2_comments: 'Called and shared pricing'
    });
    assert.equal(getNextDueFollowupDate(lead), null);
    assert.equal(isPendingFollowup(lead), false);
  });

  it('does not treat future followup2_date as pending yet', () => {
    const tomorrow = addDays(today(), 2);
    const lead = makeLead({
      lead_status: 'Demo Scheduled',
      followup2_date: tomorrow,
      followup2_comments: null
    });
    assert.equal(getNextDueFollowupDate(lead), tomorrow);
    assert.equal(isPendingFollowup(lead), false);
  });

  it('tracks Follow-up 3+ (extra_followups) after Follow-up 2 is completed', () => {
    const yesterday = addDays(today(), -2);
    const future = addDays(today(), 5);
    const lead = makeLead({
      lead_status: 'Contacted',
      followup2_date: yesterday,
      followup2_comments: 'Done FU2',
      extra_followups: [
        { date: yesterday, medium: 'Phone', comments: 'Done FU3' },
        { date: future, medium: 'Email', comments: '' },
        { date: today(), medium: 'LinkedIn', comments: '' }
      ]
    });
    assert.equal(getNextDueFollowupDate(lead), today());
    assert.equal(isPendingFollowup(lead), true);
  });

  it('excludes terminal statuses Opportunity, Postponed, and Junk Lead', () => {
    const yesterday = addDays(today(), -1);
    for (const status of ['Opportunity', 'Postponed', 'Junk Lead']) {
      const lead = makeLead({ lead_status: status, followup2_date: yesterday });
      assert.equal(getNextDueFollowupDate(lead), null);
      assert.equal(isPendingFollowup(lead), false);
    }
  });
});

describe('lead helpers & normalization', () => {
  it('detects attended leads accurately', () => {
    assert.equal(isAttendedLead(makeLead()), false);
    assert.equal(isAttendedLead(makeLead({ lead_status: 'Contacted' })), true);
    assert.equal(isAttendedLead(makeLead({ connect_date: '2026-12-02' })), true);
    assert.equal(isAttendedLead(makeLead({ comments: 'Spoke on phone' })), true);
  });

  it('normalizes legacy stage and status names cleanly', () => {
    assert.equal(normalizeStageValue('Meeting Scheduled'), 'Qualified');
    assert.equal(normalizeStageValue('Proposal Sent'), 'Proposal');
    assert.equal(normalizeStageValue('Closed Won'), 'Closed Won');
    assert.equal(normalizeStatusValue('Hot'), 'Opportunity');
    assert.equal(normalizeStatusValue('Cold'), 'New');
    assert.equal(normalizeStatusValue('Dropped'), 'Postponed');

    assert.equal(deriveStageFromStatus('New'), 'Discovery');
    assert.equal(deriveStageFromStatus('Attempted to Contact'), 'Discovery');
    assert.equal(deriveStageFromStatus('Contacted'), 'Discovery');
    assert.equal(deriveStageFromStatus('Demo Scheduled'), 'Discovery');
    assert.equal(deriveStageFromStatus('Prospect (Meeting/Demo done)'), 'Qualified');
    assert.equal(deriveStageFromStatus('Junk Lead'), 'Discovery');
    assert.equal(deriveStageFromStatus('Closed Lost'), 'Discovery');
    assert.equal(deriveStageFromStatus('Postponed'), 'Discovery');
    assert.equal(deriveStageFromStatus('Nurture'), 'Discovery');
    assert.equal(deriveStageFromStatus('Opportunity'), 'Opportunity');
  });

  it('formats company names, dates, member names, and safeNext URLs', () => {
    assert.equal(displayCompany({ company: '  Tecnoprism  ' }), 'Tecnoprism');
    assert.equal(displayCompany({ company: '' }), '—');
    assert.equal(fmtDate('2026-12-08'), '08 Dec 2026');
    assert.equal(safeNext('/executive'), '/executive');
    assert.equal(safeNext('//evil.com'), '/');
    assert.equal(safeNext('https://evil.com'), '/');

    const genericProfile: Profile = {
      id: 'p1',
      email: 'arjun.sharma@tecnoprism.com',
      full_name: 'Sales Member',
      role: 'member',
      active: true
    };
    assert.equal(formatMemberName(genericProfile), 'Arjun Sharma');
  });
});
