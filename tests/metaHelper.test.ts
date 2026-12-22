import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeLeadComments,
  encodeLeadComments,
  enrichLeadRecord,
  isValidContactNo,
  normalizePhoneForDedupe,
  parseFlexibleDate,
  parseLeadRow,
  sanitizeAndExtractEmail,
  sanitizeExternalUrl
} from '../lib/metaHelper';

describe('metaHelper validation & parsing', () => {
  it('validates contact phone numbers and rejects emails or hex IDs', () => {
    assert.equal(isValidContactNo('+91 98765 43210'), true);
    assert.equal(isValidContactNo('022-40001234'), true);
    assert.equal(isValidContactNo('john@acme.com'), false);
    assert.equal(isValidContactNo('65a1b2c3d4e5f60718293a4b'), false);
    assert.equal(isValidContactNo('N/A'), false);
  });

  it('normalizes phone numbers to last 10 digits for deduplication', () => {
    assert.equal(normalizePhoneForDedupe('+91-98765 43210'), '9876543210');
    assert.equal(normalizePhoneForDedupe('001 (415) 555-0199'), '4155550199');
    assert.equal(normalizePhoneForDedupe('12345'), '');
  });

  it('sanitizes email strings including mailto and brackets', () => {
    assert.equal(sanitizeAndExtractEmail('mailto:Alice@Acme.COM'), 'alice@acme.com');
    assert.equal(sanitizeAndExtractEmail('<Bob.Smith@Corp.io>'), 'bob.smith@corp.io');
    assert.equal(sanitizeAndExtractEmail('not-an-email'), '');
  });

  it('parses ISO, DMY, and Excel serial dates', () => {
    assert.equal(parseFlexibleDate('2026-12-08'), '2026-12-08');
    assert.equal(parseFlexibleDate('2026-12-08T14:20:00Z'), '2026-12-08');
    assert.equal(parseFlexibleDate('08/12/2026'), '2026-12-08');
    assert.equal(parseFlexibleDate(46000), '2025-12-09');
    assert.equal(parseFlexibleDate(''), null);
  });
});

describe('metaHelper metadata encode/decode roundtrip', () => {
  it('roundtrips lead metadata cleanly without corrupting user comments', () => {
    const encoded = encodeLeadComments('First call done\n<!--lead-meta:{"first_name":"Old"}-->', {
      first_name: 'Priya',
      last_name: 'Nair',
      designation: 'VP Sales',
      mobile_phone: '+91 99988 77766',
      corporate_phone: '',
      connect_medium: 'Phone',
      followup2_medium: 'LinkedIn',
      extra_followups: [{ date: '2026-12-12', medium: 'Email', comments: 'Send deck' }]
    });

    const decoded = decodeLeadComments(encoded);
    assert.equal(decoded.comments, 'First call done');
    assert.equal(decoded.meta.first_name, 'Priya');
    assert.equal(decoded.meta.designation, 'VP Sales');
    assert.equal(decoded.meta.connect_medium, 'Phone');
    assert.equal(decoded.meta.followup2_medium, 'LinkedIn');
    assert.equal(decoded.meta.extra_followups.length, 1);

    const enriched = enrichLeadRecord({ id: '1', email: 'priya@corp.com', comments: encoded });
    assert.equal(enriched.comments, 'First call done');
    assert.equal(enriched.first_name, 'Priya');
    assert.equal(enriched.mobile_phone, '+91 99988 77766');
    assert.equal(enriched.connect_medium, 'Phone');
    assert.equal(enriched.extra_followups[0].date, '2026-12-12');
  });

  it('preserves Follow-up 3 & 4 from comment metadata even when native column is default []', () => {
    const encoded = encodeLeadComments('Intro call', {
      connect_medium: 'Phone',
      followup2_medium: 'Email',
      extra_followups: [
        { date: '2026-12-15', medium: 'LinkedIn', comments: 'Follow-up 3 message' },
        { date: '2026-12-18', medium: 'WhatsApp', comments: 'Follow-up 4 ping' }
      ]
    });

    const enriched = enrichLeadRecord({
      id: '2',
      email: 'lead@corp.com',
      comments: encoded,
      extra_followups: []
    });
    assert.equal(enriched.extra_followups.length, 2);
    assert.equal(enriched.extra_followups[0].comments, 'Follow-up 3 message');
    assert.equal(enriched.extra_followups[1].medium, 'WhatsApp');
  });

  it('sanitizes and preserves Personal LinkedIn URL & Website URL end-to-end', () => {
    assert.equal(sanitizeExternalUrl('linkedin.com/in/johndoe'), 'https://linkedin.com/in/johndoe');
    assert.equal(sanitizeExternalUrl('https://acme.com'), 'https://acme.com/');
    assert.equal(sanitizeExternalUrl('0.0.0.0'), '');
    assert.equal(sanitizeExternalUrl('https://0.0.0.0/'), '');
    assert.equal(sanitizeExternalUrl('127.0.0.1'), '');
    assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeExternalUrl('user@acme.com'), '');

    const parsed = parseLeadRow({
      'First Name': 'John',
      Email: 'john@acme.com',
      'Person Linkedin Url': 'www.linkedin.com/in/johndoe',
      Website: 'acme.com'
    });
    assert.equal(parsed.linkedinUrl, 'https://www.linkedin.com/in/johndoe');
    assert.equal(parsed.websiteUrl, 'https://acme.com/');

    const encoded = encodeLeadComments('Intro note', {
      linkedin_url: parsed.linkedinUrl,
      website_url: parsed.websiteUrl
    });
    const hydrated = enrichLeadRecord({ id: '9', email: 'john@acme.com', comments: encoded });
    assert.equal(hydrated.linkedin_url, 'https://www.linkedin.com/in/johndoe');
    assert.equal(hydrated.website_url, 'https://acme.com/');
  });
});
