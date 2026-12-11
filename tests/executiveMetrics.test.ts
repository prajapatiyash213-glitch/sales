import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, today } from '../lib/format';
import { buildDealRows, buildMonthlyTrackRows, computeKpiStats } from '../lib/executiveMetrics';
import type { Lead, Profile } from '../lib/types';

function makeLead(id: string, overrides: Partial<Lead> = {}): Lead {
  return {
    id,
    email: `${id}@acme.com`,
    first_name: 'Riya',
    last_name: 'Patel',
    designation: 'VP Ops',
    company: 'Acme Inc',
    brand: 'Tecnoprism',
    owner_id: 'u1',
    lead_date: '2026-12-05',
    lead_source: 'LinkedIn',
    lead_stage: 'Discovery',
    connect_date: null,
    comments: null,
    followup2_date: null,
    followup2_comments: null,
    extra_followups: [],
    lead_status: 'New',
    created_at: '2026-12-05T10:00:00Z',
    updated_at: '2026-12-05T10:00:00Z',
    ...overrides
  };
}

describe('executiveMetrics aggregation & MQL rules', () => {
  const profiles = new Map<string, Profile>([
    ['u1', { id: 'u1', email: 'karan@tecnoprism.com', full_name: 'Karan Shah', role: 'member', active: true }]
  ]);
  const todayDt = new Date(2026, 11, 8); // 2026-12-08

  it('strictly treats only Prospect (Meeting/Demo done) status as MQL', () => {
    const leads: Lead[] = [
      makeLead('l1', { lead_status: 'Prospect (Meeting/Demo done)', lead_stage: 'Qualified', connect_date: '2026-12-06' }),
      makeLead('l2', { lead_status: 'Contacted', lead_stage: 'Discovery', connect_date: '2026-12-06' }),
      makeLead('l3', { lead_status: 'New', lead_stage: 'Discovery' })
    ];

    const dealRows = buildDealRows(leads, profiles, todayDt);
    assert.equal(dealRows[0].mql, true);
    assert.equal(dealRows[0].engaged, true);
    assert.equal(dealRows[0].contacted, false);
    assert.equal(dealRows[1].mql, false);
    assert.equal(dealRows[1].engaged, true);
    assert.equal(dealRows[1].contacted, true);
    assert.equal(dealRows[2].mql, false);
    assert.equal(dealRows[2].engaged, false);
    assert.equal(dealRows[2].contacted, false);

    const kpi = computeKpiStats(dealRows, 20, 'month', '', todayDt, '2026-12');
    assert.equal(kpi.mqlCount, 1);
    assert.equal(kpi.engagedCount, 2);
    assert.equal(kpi.contactedCount, 1);
    assert.equal(kpi.activeTarget, 20);
    assert.equal(kpi.isTargetDone, false);
  });

  it('tracks overdue open follow-ups and monthly progress accurately', () => {
    const yesterday = addDays(today(), -1);
    const leads: Lead[] = [
      makeLead('l1', {
        lead_stage: 'Qualified',
        lead_status: 'Prospect (Meeting/Demo done)',
        followup2_date: yesterday,
        followup2_comments: ''
      }),
      makeLead('l2', {
        lead_stage: 'Closed Won',
        lead_status: 'Prospect (Meeting/Demo done)',
        followup2_date: yesterday,
        followup2_comments: ''
      })
    ];

    const dealRows = buildDealRows(leads, profiles, todayDt);
    // l1 is open + overdue; l2 is Closed Won so not open/overdue
    assert.equal(dealRows[0].overdue, true);
    assert.equal(dealRows[1].overdue, false);

    const kpi = computeKpiStats(dealRows, 2, 'month', '', todayDt, '2026-12');
    assert.equal(kpi.overdue.length, 1);
    assert.equal(kpi.won.length, 1);
    assert.equal(kpi.isTargetDone, true);

    const monthly = buildMonthlyTrackRows(dealRows, 2, '2026-12');
    assert.equal(monthly[0].monthKey, '2026-12');
    assert.equal(monthly[0].mql, 2);
    assert.equal(monthly[0].pct, 100);
    assert.equal(monthly[0].done, true);
  });

  it('collects connect, followup2, and extra followup mediums cleanly', () => {
    const leads: Lead[] = [
      makeLead('m1', {
        connect_medium: 'Phone',
        followup2_medium: 'Email',
        extra_followups: [{ date: '2026-12-09', medium: 'WhatsApp', comments: '' }]
      }),
      makeLead('m2')
    ];

    const dealRows = buildDealRows(leads, profiles, todayDt);
    assert.equal(dealRows[0].medium, 'WhatsApp');
    assert.deepEqual(dealRows[0].mediums, ['Phone', 'Email', 'WhatsApp']);
    assert.equal(dealRows[1].medium, '—');
    assert.deepEqual(dealRows[1].mediums, []);
  });
});
