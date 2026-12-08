-- =====================================================================
-- P2 Migration: Native Lead Columns & Super Admin Role Check
-- Safe & idempotent: can be run multiple times in Supabase SQL Editor.
-- =====================================================================

-- 1. Ensure public.profiles.role allows 'super_admin' alongside existing roles
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('admin', 'manager', 'member', 'super_admin'));

-- 2. Native columns on public.leads (replaces reliance on <!--lead-meta:...--> comments over time)
alter table public.leads add column if not exists company          text default '';
alter table public.leads add column if not exists first_name       text default '';
alter table public.leads add column if not exists last_name        text default '';
alter table public.leads add column if not exists designation      text default '';
alter table public.leads add column if not exists mobile_phone     text default '';
alter table public.leads add column if not exists corporate_phone  text default '';
alter table public.leads add column if not exists contact_no       text default '';
alter table public.leads add column if not exists connect_medium   text default '';
alter table public.leads add column if not exists followup2_medium text default '';
alter table public.leads add column if not exists extra_followups  jsonb not null default '[]'::jsonb;

-- 3. Optional index for fast date & stage filtering on executive/workspace views
create index if not exists leads_followup2_date_idx on public.leads (followup2_date);
create index if not exists leads_connect_date_idx   on public.leads (connect_date);
