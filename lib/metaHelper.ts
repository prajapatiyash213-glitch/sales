/**
 * Lead Metadata Helpers
 * Handles robust column extraction from CSV / XLSX and transparently persists
 * first_name, last_name, designation, and contact_no in Supabase even if the
 * Postgres schema has not had migrations applied yet.
 */

export function cleanValue(v: any): string {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  if (s.toLowerCase() === 'undefined' || s.toLowerCase() === 'null') return '';
  return s;
}

export function normalizeKey(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isValidContactNo(val: string): boolean {
  if (!val) return false;
  const s = String(val).trim();
  // Under NO circumstances should an email or string containing @ be a contact number
  if (s.includes('@')) return false;
  // Hex IDs (like Apollo/MongoDB 16+ hex chars) are IDs, not phone numbers
  if (/^[a-f0-9]{16,}$/i.test(s.replace(/\s+/g, ''))) return false;
  // Must contain at least one digit
  if (!/\d/.test(s)) return false;
  // Must not have more letters than digits
  const letters = (s.match(/[a-zA-Z]/g) || []).length;
  const digits = (s.match(/\d/g) || []).length;
  if (letters > digits) return false;
  return true;
}

export function normalizePhoneForDedupe(val: any): string {
  if (!val) return '';
  const digits = String(val).replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits.length >= 7 ? digits : '';
}


export function isValidName(val: string): boolean {
  if (!val) return false;
  const s = String(val).trim();
  if (s.includes('@')) return false;
  if (/^(http|https|www\.)/i.test(s)) return false;
  return true;
}

export function isValidText(val: string): boolean {
  if (!val) return false;
  const s = String(val).trim();
  if (s.includes('@')) return false;
  return true;
}

export function sanitizeExternalUrl(val: any): string {
  if (!val) return '';
  let s = String(val).trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (low === 'undefined' || low === 'null' || low === 'n/a' || low === '-') return '';
  if (s.includes('@') || /\s/.test(s)) return '';
  if (/^(javascript|data|vbscript|file):/i.test(s)) return '';
  if (!/^https?:\/\//i.test(s)) {
    s = `https://${s.replace(/^\/+/, '')}`;
  }
  try {
    const parsed = new URL(s);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.') || host === 'localhost') return '';
    // Reject bare IPv4 / numeric placeholders like 0.0.0.0 or 127.0.0.1 and require a valid TLD
    if (/^[\d.]+$/.test(host) || !/\.[a-z]{2,}$/i.test(host)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export interface ExtractOptions {
  excludeKeySubstrings?: string[];
  validator?: (val: string) => boolean;
}

export function extractFromRow(
  row: Record<string, any>,
  aliasList: string[],
  options?: ExtractOptions
): string {
  const normAliases = aliasList.map(normalizeKey);
  const excludeSubs = (options?.excludeKeySubstrings || []).map(normalizeKey);
  const validator = options?.validator || ((v: string) => !!v);

  // 1st pass: exact match on normalized key
  // If an exact matching column exists in the row:
  // If it has a valid value, return it.
  // If it is blank/empty, return '' immediately!
  // A column that was explicitly present in Excel but left blank MUST remain blank (no fallback guessing).
  for (const alias of normAliases) {
    for (const key of Object.keys(row)) {
      const normK = normalizeKey(key);
      if (normK === alias) {
        const val = cleanValue(row[key]);
        if (val && validator(val)) return val;
        return '';
      }
    }
  }

  // 2nd pass: key contains alias (e.g. key 'corporate_phone_number' contains 'corporatephone')
  // Only for specific aliases >= 5 chars to avoid short generic matches like 'name' or 'date',
  // and excluding forbidden substrings (e.g. 'email' when searching for phone).
  for (const alias of normAliases) {
    if (alias.length < 5) continue;
    for (const key of Object.keys(row)) {
      const normK = normalizeKey(key);
      if (excludeSubs.some(sub => normK.includes(sub))) continue;
      if (normK.includes(alias)) {
        const val = cleanValue(row[key]);
        if (val && validator(val)) return val;
      }
    }
  }

  return '';
}

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sanitizeAndExtractEmail(raw: any): string {
  if (!raw) return '';
  let str = String(raw).trim();
  str = str.replace(/^mailto:/i, '').replace(/^[<("'`]+|[>)"'`]+$/g, '').trim();
  if (EMAIL_REGEX.test(str)) return str.toLowerCase();
  const m = str.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (m && EMAIL_REGEX.test(m[0])) return m[0].toLowerCase();
  return '';
}

export function extractEmailFromRow(row: Record<string, any>): string {
  const normAliases = ['email', 'emailid', 'workemail', 'emailaddress', 'leademail'];

  // 1st pass: exact match on alias
  for (const alias of normAliases) {
    for (const key of Object.keys(row)) {
      if (normalizeKey(key) === alias) {
        const email = sanitizeAndExtractEmail(row[key]);
        if (email) return email;
      }
    }
  }

  // 2nd pass: contains alias, but explicitly ignore non-email fields like "Company Name for Emails" or "Email Open"
  for (const alias of normAliases) {
    for (const key of Object.keys(row)) {
      const k = normalizeKey(key);
      if (k.includes(alias) && !k.includes('company') && !k.includes('status') && !k.includes('source') && !k.includes('open') && !k.includes('bounce')) {
        const email = sanitizeAndExtractEmail(row[key]);
        if (email) return email;
      }
    }
  }

  return '';
}

export function parseFlexibleDate(val: any): string | null {
  if (!val) return null;
  let str = String(val).trim();
  if (!str || str.toLowerCase() === 'undefined' || str.toLowerCase() === 'null') return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];

  if (typeof val === 'number' || /^\d{5}$/.test(str)) {
    const num = Number(val);
    if (!isNaN(num) && num > 20000 && num < 60000) {
      const utc_days = Math.floor(num - 25569);
      const utc_value = utc_days * 86400;
      const date_info = new Date(utc_value * 1000);
      return date_info.toISOString().split('T')[0];
    }
  }

  const dmyMatch = str.match(/^(\d{1,2})[\.\/-](\d{1,2})[\.\/-](\d{4})/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const year = dmyMatch[3];
    return `${year}-${month}-${day}`;
  }

  const clean = str.replace(/(\d+)(st|nd|rd|th)/gi, '$1');
  if (!/\d{4}/.test(clean)) {
    const currentYear = new Date().getFullYear();
    const withYear = `${clean} ${currentYear}`;
    const pYear = new Date(withYear);
    if (!isNaN(pYear.getTime())) {
      const y = pYear.getFullYear();
      const m = String(pYear.getMonth() + 1).padStart(2, '0');
      const d = String(pYear.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  const parsed = new Date(clean);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return null;
}

export const FIRST_NAME_ALIASES = ['first name', 'firstname', 'fname', 'first_name', 'given name'];
export const LAST_NAME_ALIASES = ['last name', 'lastname', 'lname', 'last_name', 'surname'];
export const FULL_NAME_ALIASES = ['name', 'full name', 'fullname', 'contact name', 'person name', 'lead name'];
export const DESIGNATION_ALIASES = ['designation', 'title', 'role', 'job title', 'position', 'seniority'];
export const MOBILE_PHONE_ALIASES = [
  'mobile phone',
  'mobile no',
  'mobileno',
  'mobile number',
  'mobile',
  'cell phone',
  'cell',
  'personal phone',
  'direct phone',
  'contact no',
  'contact number',
  'contactno',
  'contact#',
  'phone number',
  'phone no',
  'phoneno',
  'phone',
  'telephone'
];
export const CORPORATE_PHONE_ALIASES = [
  'corporate phone',
  'corporate phone number',
  'corporate phone no',
  'corp phone',
  'company phone',
  'office phone',
  'work phone',
  'work direct phone',
  'business phone',
  'landline'
];
export const CONTACT_NO_ALIASES = [
  'contact no',
  'contact number',
  'contactno',
  'contact#',
  'corporate phone',
  'corporate phone number',
  'corporate phone no',
  'corp phone',
  'mobile phone',
  'mobile no',
  'mobileno',
  'mobile number',
  'mobile',
  'phone number',
  'phone no',
  'phoneno',
  'phone',
  'cell phone',
  'cell',
  'work direct phone',
  'work phone',
  'company phone',
  'direct phone',
  'telephone'
];
export const EMAIL_ALIASES = ['email', 'email id', 'work email', 'email address', 'lead email'];
export const COMPANY_ALIASES = ['company', 'company name', 'company name for emails', 'client', 'account', 'organization'];
export const LINKEDIN_URL_ALIASES = [
  'person linkedin url',
  'personal linkedin url',
  'personal linkedin',
  'linkedin url',
  'linkedin profile',
  'linkedin link',
  'linkedin',
  'linkedin_url'
];
export const WEBSITE_URL_ALIASES = [
  'website',
  'company website',
  'website url',
  'company url',
  'company domain',
  'domain',
  'homepage',
  'website_url'
];

export const CONNECT_DATE_ALIASES = [
  'date of connect',
  'connect date',
  'date of contact',
  'first connect date',
  'connect_date',
  'date'
];

export const COMMENTS_ALIASES = [
  'comments',
  'comment',
  'first connect comments',
  'connect comments',
  'action',
  'lead comment',
  'notes',
  'note'
];

export const FOLLOWUP2_DATE_ALIASES = [
  'follow-up 2 date',
  'followup 2 date',
  'follow up 2 date',
  'followup2 date',
  'follow-up date',
  'followup date',
  'followup2_date'
];

export const FOLLOWUP2_COMMENTS_ALIASES = [
  'follow-up 2 comments',
  'follow-up 2 notes',
  'followup 2 comments',
  'followup 2 notes',
  'follow-up briefs',
  'follow-up comments',
  'followup comments',
  'comments_1',
  'comments 2',
  'second comments',
  'followup2_comments'
];

export function parseLeadRow(row: Record<string, any>) {
  let firstName = extractFromRow(row, FIRST_NAME_ALIASES, {
    excludeKeySubstrings: ['company', 'brand', 'email', 'mail', 'file', 'sheet', 'user', 'owner', 'account'],
    validator: isValidName
  });
  let lastName = extractFromRow(row, LAST_NAME_ALIASES, {
    excludeKeySubstrings: ['company', 'brand', 'email', 'mail', 'file', 'sheet', 'user', 'owner', 'account'],
    validator: isValidName
  });
  if (!firstName && !lastName) {
    const fullName = extractFromRow(row, FULL_NAME_ALIASES, {
      excludeKeySubstrings: ['company', 'brand', 'email', 'mail', 'file', 'sheet', 'user', 'owner', 'account'],
      validator: isValidName
    });
    if (fullName) {
      const parts = fullName.split(/\s+/);
      firstName = parts[0] || '';
      lastName = parts.slice(1).join(' ') || '';
    }
  }
  const designation = extractFromRow(row, DESIGNATION_ALIASES, {
    excludeKeySubstrings: ['email', 'mail', 'company', 'brand', 'file', 'sheet'],
    validator: isValidText
  });
  const mobilePhone = extractFromRow(row, MOBILE_PHONE_ALIASES, {
    excludeKeySubstrings: ['corporate', 'corp', 'company', 'office', 'work', 'email', 'mail', 'id', 'name', 'person', 'title', 'brand', 'source', 'stage', 'status', 'url', 'web', 'link'],
    validator: isValidContactNo
  });
  const corporatePhone = extractFromRow(row, CORPORATE_PHONE_ALIASES, {
    excludeKeySubstrings: ['mobile', 'cell', 'personal', 'email', 'mail', 'id', 'name', 'person', 'title', 'brand', 'source', 'stage', 'status', 'url', 'web', 'link'],
    validator: isValidContactNo
  });
  const validMobile = isValidContactNo(mobilePhone) ? mobilePhone.replace(/^'+/, '').trim() : '';
  const validCorporate = isValidContactNo(corporatePhone) ? corporatePhone.replace(/^'+/, '').trim() : '';
  const contactNo = validMobile || validCorporate || '';
  const email = extractEmailFromRow(row);
  const company = extractFromRow(row, COMPANY_ALIASES, {
    excludeKeySubstrings: ['email', 'mail', 'user', 'owner', 'contact', 'person', 'phone', 'linkedin', 'website', 'url'],
    validator: isValidText
  });
  const rawLinkedinUrl = extractFromRow(row, LINKEDIN_URL_ALIASES, {
    excludeKeySubstrings: ['company', 'email', 'mail', 'status', 'source'],
    validator: (v) => Boolean(sanitizeExternalUrl(v))
  });
  const rawWebsiteUrl = extractFromRow(row, WEBSITE_URL_ALIASES, {
    excludeKeySubstrings: ['linkedin', 'facebook', 'twitter', 'instagram', 'email', 'apollo'],
    validator: (v) => Boolean(sanitizeExternalUrl(v))
  });
  const linkedinUrl = sanitizeExternalUrl(rawLinkedinUrl);
  const websiteUrl = sanitizeExternalUrl(rawWebsiteUrl);
  const connectDate = parseFlexibleDate(extractFromRow(row, CONNECT_DATE_ALIASES));
  const comments = extractFromRow(row, COMMENTS_ALIASES);
  const followup2Date = parseFlexibleDate(extractFromRow(row, FOLLOWUP2_DATE_ALIASES));
  const followup2Comments = extractFromRow(row, FOLLOWUP2_COMMENTS_ALIASES);

  return {
    firstName: isValidName(firstName) ? firstName : '',
    lastName: isValidName(lastName) ? lastName : '',
    designation: isValidText(designation) ? designation : '',
    mobilePhone: validMobile,
    corporatePhone: validCorporate,
    contactNo,
    email,
    company: isValidText(company) ? company : '',
    linkedinUrl,
    websiteUrl,
    connectDate,
    comments,
    followup2Date,
    followup2Comments
  };
}

export interface ExtraFollowupMeta {
  date: string;
  medium?: string;
  comments: string;
}

function sanitizeExtraFollowups(list: any): ExtraFollowupMeta[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(item => item && typeof item === 'object')
    .map(item => ({
      date: typeof item.date === 'string' ? item.date.trim() : '',
      medium: typeof item.medium === 'string' ? item.medium.trim() : '',
      comments: typeof item.comments === 'string' ? item.comments.trim() : ''
    }))
    .filter(item => Boolean(item.date || item.medium || item.comments));
}

export function encodeLeadComments(
  userComments: string | null | undefined,
  meta: {
    first_name?: string | null;
    last_name?: string | null;
    designation?: string | null;
    contact_no?: string | null;
    mobile_phone?: string | null;
    corporate_phone?: string | null;
    linkedin_url?: string | null;
    website_url?: string | null;
    connect_medium?: string | null;
    followup2_medium?: string | null;
    extra_followups?: ExtraFollowupMeta[] | null;
  }
): string {
  const base = (userComments || '').replace(/<!--lead-meta:[\s\S]*?-->/g, '').trim();
  const validMobile = isValidContactNo(meta.mobile_phone || '') ? (meta.mobile_phone || '') : '';
  const validCorporate = isValidContactNo(meta.corporate_phone || '') ? (meta.corporate_phone || '') : '';
  const fallbackContact = isValidContactNo(meta.contact_no || '') ? (meta.contact_no || '') : '';
  const cleanExtraFollowups = sanitizeExtraFollowups(meta.extra_followups);
  const payload: Record<string, any> = {
    mobile_phone: validMobile,
    corporate_phone: validCorporate,
    contact_no: validMobile || validCorporate || fallbackContact,
    first_name: isValidName(meta.first_name || '') ? (meta.first_name || '') : '',
    last_name: isValidName(meta.last_name || '') ? (meta.last_name || '') : '',
    designation: isValidText(meta.designation || '') ? (meta.designation || '') : ''
  };
  if (meta.connect_medium && meta.connect_medium.trim()) {
    payload.connect_medium = meta.connect_medium.trim();
  }
  const cleanLinkedin = sanitizeExternalUrl(meta.linkedin_url);
  if (cleanLinkedin) {
    payload.linkedin_url = cleanLinkedin;
  }
  const cleanWebsite = sanitizeExternalUrl(meta.website_url);
  if (cleanWebsite) {
    payload.website_url = cleanWebsite;
  }
  if (meta.followup2_medium && meta.followup2_medium.trim()) {
    payload.followup2_medium = meta.followup2_medium.trim();
  }
  if (cleanExtraFollowups.length > 0) {
    payload.extra_followups = cleanExtraFollowups;
  }
  const metaTag = `<!--lead-meta:${JSON.stringify(payload)}-->`;
  return base ? `${base}\n${metaTag}` : metaTag;
}

export function decodeLeadComments(rawComments: string | null | undefined): { comments: string; meta: Record<string, any> } {
  if (!rawComments) return { comments: '', meta: {} };
  const match = rawComments.match(/<!--lead-meta:([\s\S]*?)-->/);
  let meta: Record<string, any> = {};
  if (match && match[1]) {
    try {
      meta = JSON.parse(match[1]);
    } catch {}
  }
  const comments = rawComments.replace(/<!--lead-meta:[\s\S]*?-->/g, '').trim();
  return { comments, meta };
}

export function enrichLeadRecord(lead: any, metaCache: Record<string, any> = {}): any {
  const idMeta = lead.id ? metaCache[lead.id] : null;
  const emailMeta = lead.email ? metaCache[lead.email.toLowerCase()] : null;
  const { comments: cleanComments, meta: commentMeta } = decodeLeadComments(lead.comments);

  const rawFirstName = lead.first_name || commentMeta.first_name || idMeta?.firstName || idMeta?.first_name || emailMeta?.firstName || emailMeta?.first_name || '';
  const firstName = isValidName(rawFirstName) ? rawFirstName : '';
  const rawLastName = lead.last_name || commentMeta.last_name || idMeta?.lastName || idMeta?.last_name || emailMeta?.lastName || emailMeta?.last_name || '';
  const lastName = isValidName(rawLastName) ? rawLastName : '';
  const rawDesignation = lead.designation || commentMeta.designation || idMeta?.designation || emailMeta?.designation || '';
  const designation = isValidText(rawDesignation) ? rawDesignation : '';

  const hasExplicitSplit =
    'mobile_phone' in commentMeta ||
    'corporate_phone' in commentMeta ||
    Boolean(lead.mobile_phone || lead.corporate_phone || idMeta?.mobilePhone || idMeta?.mobile_phone || idMeta?.corporatePhone || idMeta?.corporate_phone || emailMeta?.mobilePhone || emailMeta?.mobile_phone || emailMeta?.corporatePhone || emailMeta?.corporate_phone);

  const rawMobile = lead.mobile_phone || commentMeta.mobile_phone || idMeta?.mobilePhone || idMeta?.mobile_phone || emailMeta?.mobilePhone || emailMeta?.mobile_phone || '';
  const rawCorporate = lead.corporate_phone || commentMeta.corporate_phone || idMeta?.corporatePhone || idMeta?.corporate_phone || emailMeta?.corporatePhone || emailMeta?.corporate_phone || '';
  const rawContactNo = lead.contact_no || commentMeta.contact_no || idMeta?.contactNo || idMeta?.contact_no || emailMeta?.contactNo || emailMeta?.contact_no || '';

  let mobilePhone = isValidContactNo(rawMobile) ? rawMobile : '';
  const corporatePhone = isValidContactNo(rawCorporate) ? rawCorporate : '';
  const legacyContactNo = isValidContactNo(rawContactNo) ? rawContactNo : '';

  // Legacy records before the mobile/corporate split keep their contact_no visible under Mobile Phone
  if (!hasExplicitSplit && !mobilePhone && !corporatePhone && legacyContactNo) {
    mobilePhone = legacyContactNo;
  }

  const contactNo = mobilePhone || corporatePhone || legacyContactNo;
  const rawCompany = lead.company || idMeta?.company || emailMeta?.company || '';
  const company = isValidText(rawCompany) ? rawCompany : '';
  const linkedinUrl = sanitizeExternalUrl(
    lead.linkedin_url || commentMeta.linkedin_url || idMeta?.linkedinUrl || idMeta?.linkedin_url || emailMeta?.linkedinUrl || emailMeta?.linkedin_url || ''
  );
  const websiteUrl = sanitizeExternalUrl(
    lead.website_url || commentMeta.website_url || idMeta?.websiteUrl || idMeta?.website_url || emailMeta?.websiteUrl || emailMeta?.website_url || ''
  );
  const connectDate = parseFlexibleDate(lead.connect_date || lead.date_of_connect) || lead.connect_date || lead.date_of_connect || null;
  const connectMedium = lead.connect_medium || commentMeta.connect_medium || idMeta?.connectMedium || emailMeta?.connectMedium || '';
  const followup2Date = parseFlexibleDate(lead.followup2_date) || lead.followup2_date || null;
  const followup2Medium = lead.followup2_medium || commentMeta.followup2_medium || idMeta?.followup2Medium || emailMeta?.followup2Medium || '';
  const nativeExtras = sanitizeExtraFollowups(lead.extra_followups);
  const commentExtras = sanitizeExtraFollowups(commentMeta.extra_followups);
  const cachedExtras = sanitizeExtraFollowups(idMeta?.extraFollowups ?? emailMeta?.extraFollowups ?? []);
  const extraFollowups =
    nativeExtras.length > 0
      ? nativeExtras
      : commentExtras.length > 0
      ? commentExtras
      : cachedExtras;

  return {
    ...lead,
    connect_date: connectDate,
    connect_medium: connectMedium,
    followup2_date: followup2Date,
    followup2_medium: followup2Medium,
    followup2_comments: lead.followup2_comments || '',
    extra_followups: extraFollowups,
    comments: cleanComments,
    first_name: firstName,
    last_name: lastName,
    designation,
    mobile_phone: mobilePhone,
    corporate_phone: corporatePhone,
    contact_no: contactNo,
    linkedin_url: linkedinUrl,
    website_url: websiteUrl,
    company
  };
}
