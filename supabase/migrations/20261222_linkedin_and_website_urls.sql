-- =====================================================================
-- Migration: Personal LinkedIn URL & Company Website URL columns
-- Safe & idempotent: can be run multiple times in Supabase SQL Editor.
-- =====================================================================

alter table public.leads add column if not exists linkedin_url text default '';
alter table public.leads add column if not exists website_url  text default '';
