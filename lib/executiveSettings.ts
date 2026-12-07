import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

const BUCKET = 'lead-imports';
const SETTINGS_PATH = 'executive-settings.json';
export const DEFAULT_MONTHLY_MQL_TARGET = 20;

export interface ExecutiveSettings {
  monthlyMqlTarget: number;
  updatedAt?: string;
  updatedBy?: string;
}

export async function readExecutiveSettings(admin: SupabaseClient): Promise<ExecutiveSettings> {
  try {
    const { data, error } = await admin.storage.from(BUCKET).download(SETTINGS_PATH);
    if (error || !data) {
      return { monthlyMqlTarget: DEFAULT_MONTHLY_MQL_TARGET };
    }
    const text = await data.text();
    const parsed = JSON.parse(text);
    const num = Number(parsed?.monthlyMqlTarget);
    return {
      monthlyMqlTarget: Number.isFinite(num) && num >= 0 ? Math.round(num) : DEFAULT_MONTHLY_MQL_TARGET,
      updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : undefined,
      updatedBy: typeof parsed?.updatedBy === 'string' ? parsed.updatedBy : undefined
    };
  } catch {
    return { monthlyMqlTarget: DEFAULT_MONTHLY_MQL_TARGET };
  }
}

export async function writeExecutiveSettings(
  admin: SupabaseClient,
  input: { monthlyMqlTarget: number; updatedBy?: string }
): Promise<ExecutiveSettings> {
  const { data: bucket } = await admin.storage.getBucket(BUCKET);
  if (!bucket) {
    await admin.storage.createBucket(BUCKET, { public: false });
  }
  const cleanTarget = Math.max(0, Math.round(Number(input.monthlyMqlTarget) || 0));
  const payload: ExecutiveSettings = {
    monthlyMqlTarget: cleanTarget,
    updatedAt: new Date().toISOString(),
    updatedBy: input.updatedBy
  };
  const { error } = await admin.storage.from(BUCKET).upload(
    SETTINGS_PATH,
    Buffer.from(JSON.stringify(payload, null, 2), 'utf-8'),
    { contentType: 'application/json', upsert: true }
  );
  if (error) throw new Error(error.message);
  return payload;
}
