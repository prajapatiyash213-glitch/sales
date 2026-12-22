import type { SupabaseClient } from '@supabase/supabase-js';

export const OPTIONAL_LEAD_COLUMNS = [
  'first_name',
  'last_name',
  'designation',
  'mobile_phone',
  'corporate_phone',
  'contact_no',
  'linkedin_url',
  'website_url',
  'connect_medium',
  'followup2_medium',
  'extra_followups'
] as const;

export function isSchemaColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST204' ||
    Boolean(error.message?.includes('column')) ||
    Boolean(error.message?.includes('company'))
  );
}

export function stripOptionalLeadColumns(
  row: Record<string, any>,
  errMessage?: string
): Record<string, any> {
  const copy = { ...row };
  for (const col of OPTIONAL_LEAD_COLUMNS) {
    delete copy[col];
  }
  if (errMessage?.includes('company')) {
    delete copy.company;
  }
  return copy;
}

export async function insertLeadWithFallback(
  admin: SupabaseClient,
  payload: Record<string, any>
): Promise<{ data: any; error: any }> {
  let { data, error } = await admin.from('leads').insert(payload).select().maybeSingle();
  if (error && isSchemaColumnError(error)) {
    const fallback = stripOptionalLeadColumns(payload, error.message);
    const retry = await admin.from('leads').insert(fallback).select().maybeSingle();
    data = retry.data;
    error = retry.error;
  }
  return { data, error };
}

export async function insertLeadsBatchWithFallback(
  admin: SupabaseClient,
  rows: Record<string, any>[]
): Promise<{ data: any[] | null; error: any }> {
  if (rows.length === 0) return { data: [], error: null };
  let { data, error } = await admin.from('leads').insert(rows).select();
  if (error && isSchemaColumnError(error)) {
    const errMsg = error.message;
    const fallbackRows = rows.map(r => stripOptionalLeadColumns(r, errMsg));
    const retry = await admin.from('leads').insert(fallbackRows).select();
    data = retry.data;
    error = retry.error;
  }
  return { data, error };
}

export async function updateLeadWithFallback(
  admin: SupabaseClient,
  id: string,
  patch: Record<string, any>,
  selectRow = true
): Promise<{ data: any; error: any }> {
  const exec = (body: Record<string, any>) =>
    selectRow
      ? admin.from('leads').update(body).eq('id', id).select().maybeSingle()
      : admin.from('leads').update(body).eq('id', id);

  let { data, error } = await exec(patch);
  if (error && isSchemaColumnError(error)) {
    const fallback = stripOptionalLeadColumns(patch, error.message);
    if (Object.keys(fallback).length === 0) {
      return { data: null, error: null };
    }
    const retry = await exec(fallback);
    data = retry.data;
    error = retry.error;
  }
  return { data, error };
}
