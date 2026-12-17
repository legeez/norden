-- Norden Trading — quote requests from the website form (Admin -> Quote Requests)
-- Run this ONCE in Supabase: SQL Editor -> New query -> paste -> Run.
-- It is safe to run more than once. Until you run it the form still works: every
-- request is sent to you by Telegram or email, it is just not saved in the admin list.

create table if not exists quote_requests (
  id            bigint generated always as identity primary key,
  name          text not null,
  phone         text not null,
  email         text not null default '',
  service       text not null default '',
  contact_pref  text not null default 'phone',     -- phone | whatsapp | email
  message       text not null,
  lang          text not null default 'en',
  status        text not null default 'new',       -- new | contacted | won | closed
  admin_note    text not null default '',
  created_at    timestamptz not null default now()
);
alter table quote_requests enable row level security;
create index if not exists quote_requests_created_idx on quote_requests (created_at desc);
create index if not exists quote_requests_phone_idx on quote_requests (phone, created_at desc);
