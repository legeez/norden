-- Norden Trading — detailed content for each service page (Admin -> Services & Prices)
-- Run this ONCE in Supabase: SQL Editor -> New query -> paste -> Run. Safe to repeat.
-- Until you run it the service pages keep working exactly as before.

alter table services add column if not exists content jsonb not null default '{}'::jsonb;
