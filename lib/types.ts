export type Role = 'admin' | 'manager' | 'member' | 'super_admin';

export type FollowupMedium = 'Phone' | 'Email' | 'LinkedIn' | 'WhatsApp';

export interface ExtraFollowup {
  date: string;
  medium?: string;
  comments: string;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  active: boolean;
  created_at?: string;
  allowed_member_ids?: string[];
  allowed_companies?: string[];
}

export interface Lead {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  designation?: string | null;
  contact_no?: string | null;
  mobile_phone?: string | null;
  corporate_phone?: string | null;
  linkedin_url?: string | null;
  website_url?: string | null;
  company?: string | null;
  brand: string;
  owner_id: string;
  lead_date: string;
  lead_source: string;
  lead_stage: string;
  connect_date: string | null;
  connect_medium?: string | null;
  comments: string | null;
  followup2_date: string | null;
  followup2_medium?: string | null;
  followup2_comments: string | null;
  extra_followups?: ExtraFollowup[];
  lead_status: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImportFileRecord {
  id: string;
  fileName: string;
  size: number;
  uploadedAt: string;
  uploadedBy: string;
  uploadedById?: string;
  totalRows: number;
  insertedCount: number;
  skippedCount?: number;
  brand?: string;
  leadSource?: string;
  ownerName?: string;
  companies?: string[];
  leadIds?: string[];
  storagePath?: string;
  isHistorical?: boolean;
}

export interface Activity {
  id: number;
  lead_id: string | null;
  lead_owner_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  action: 'created' | 'updated' | 'deleted';
  company?: string | null;
  brand: string | null;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  created_at: string;
}
