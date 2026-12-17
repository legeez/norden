-- Norden Trading — admin login protection (blocks repeated wrong passwords)
-- Run this ONCE in Supabase: SQL Editor -> New query -> paste -> Run. Safe to repeat.
-- Without it the protection still works, but only inside one server instance.

create table if not exists login_attempts (
  id          bigint generated always as identity primary key,
  ip_hash     text not null,                 -- a one-way hash, never the address itself
  ok          boolean not null default false,
  created_at  timestamptz not null default now()
);
alter table login_attempts enable row level security;
create index if not exists login_attempts_recent_idx on login_attempts (created_at desc);
create index if not exists login_attempts_ip_idx on login_attempts (ip_hash, created_at desc);
