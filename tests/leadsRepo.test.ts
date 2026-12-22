import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSchemaColumnError, stripOptionalLeadColumns } from '../lib/leadsRepo';

describe('leadsRepo schema fallback helpers', () => {
  it('detects missing PostgREST/Postgres column errors accurately', () => {
    assert.equal(isSchemaColumnError({ code: 'PGRST204', message: 'Could not find column' }), true);
    assert.equal(isSchemaColumnError({ message: 'column "connect_medium" does not exist' }), true);
    assert.equal(isSchemaColumnError({ code: '23505', message: 'duplicate key violation' }), false);
    assert.equal(isSchemaColumnError(null), false);
  });

  it('strips unmigrated optional columns while preserving core fields', () => {
    const payload = {
      email: 'a@b.com',
      brand: 'Tecnoprism',
      company: 'Acme',
      first_name: 'A',
      last_name: 'B',
      mobile_phone: '9999999999',
      linkedin_url: 'https://linkedin.com/in/a',
      website_url: 'https://acme.com',
      connect_medium: 'Phone',
      followup2_medium: 'Email',
      extra_followups: [{ date: '2026-12-10', comments: '' }],
      lead_stage: 'Discovery'
    };

    const stripped = stripOptionalLeadColumns(payload, 'Could not find column connect_medium');
    assert.equal(stripped.email, 'a@b.com');
    assert.equal(stripped.company, 'Acme');
    assert.equal('first_name' in stripped, false);
    assert.equal('linkedin_url' in stripped, false);
    assert.equal('website_url' in stripped, false);
    assert.equal('connect_medium' in stripped, false);
    assert.equal('extra_followups' in stripped, false);

    const strippedWithCompany = stripOptionalLeadColumns(payload, 'column "company" does not exist');
    assert.equal('company' in strippedWithCompany, false);
  });
});
