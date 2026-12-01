-- Run this once: Supabase dashboard > SQL Editor > New query > paste > Run.
-- Safe to run again.

create table if not exists settings (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

create table if not exists connections (                  -- logged-in accounts; secret = tokens
  user_id     uuid not null references auth.users(id) on delete cascade,
  provider    text not null,                              -- google | meta
  secret      jsonb not null default '{}'::jsonb,
  info        jsonb not null default '{}'::jsonb,         -- display info only (names)
  updated_at  timestamptz not null default now(),
  primary key (user_id, provider)
);

create table if not exists jobs (                         -- one run = one platform
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  platform      text not null,
  niche         text not null,
  keywords      jsonb not null default '[]'::jsonb,
  settings      jsonb not null default '{}'::jsonb,
  status        text not null default 'queued',           -- queued running awaiting_approval scheduled done failed
  stage         text not null default 'research',
  steps         jsonb not null default '{}'::jsonb,
  data          jsonb not null default '{}'::jsonb,       -- research, analysis, selection, metadata, schedule
  log           jsonb not null default '[]'::jsonb,
  result        jsonb,
  error         text,
  scheduled_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists jobs_status_scheduled on jobs (status, scheduled_at);
create index if not exists jobs_created on jobs (created_at desc);

create table if not exists used_media (                   -- so a video is not posted twice to a platform
  user_id   uuid not null references auth.users(id) on delete cascade,
  platform  text not null,
  name      text not null,
  job_id    uuid,
  used_at   timestamptz not null default now(),
  primary key (user_id, platform, name)
);

-- Upgrade earlier single-user installations without discarding their data.
alter table settings add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table connections add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table jobs add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table used_media add column if not exists user_id uuid references auth.users(id) on delete cascade;

do $$
declare
  constraint_name text;
  constraint_def text;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'settings' and column_name = 'id') then
    select conname into constraint_name from pg_constraint where conrelid = 'public.settings'::regclass and contype = 'p';
    if constraint_name is not null then execute format('alter table public.settings drop constraint %I', constraint_name); end if;
    alter table public.settings drop constraint if exists settings_id_check;
    alter table public.settings drop column id;
  end if;
  select conname, pg_get_constraintdef(oid) into constraint_name, constraint_def from pg_constraint where conrelid = 'public.connections'::regclass and contype = 'p';
  if constraint_def = 'PRIMARY KEY (provider)' then
    execute format('alter table public.connections drop constraint %I', constraint_name);
  end if;
  select conname, pg_get_constraintdef(oid) into constraint_name, constraint_def from pg_constraint where conrelid = 'public.used_media'::regclass and contype = 'p';
  if constraint_def = 'PRIMARY KEY (platform, name)' then
    execute format('alter table public.used_media drop constraint %I', constraint_name);
  end if;
end
$$;

create unique index if not exists settings_user_id_key on settings (user_id);
create unique index if not exists connections_user_provider_key on connections (user_id, provider);
create unique index if not exists used_media_user_platform_name_key on used_media (user_id, platform, name);
create index if not exists jobs_user_created on jobs (user_id, created_at desc);

create or replace function public.claim_legacy_data(owner_id uuid)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed_job_ids uuid[];
begin
  perform pg_advisory_xact_lock(hashtext('social-autopilot-legacy-owner')::bigint);
  update settings set user_id = owner_id where user_id is null;
  update connections set user_id = owner_id where user_id is null;
  with claimed as (
    update jobs set user_id = owner_id where user_id is null returning id
  )
  select coalesce(array_agg(id), array[]::uuid[]) into claimed_job_ids from claimed;
  update used_media set user_id = owner_id where user_id is null;
  return claimed_job_ids;
end;
$$;

revoke all on function public.claim_legacy_data(uuid) from public, anon, authenticated;
grant execute on function public.claim_legacy_data(uuid) to service_role;

-- Lock the tables: with row level security on and no policies, the public (anon) key can read nothing.
-- Only the server, using the secret/service_role key, can access them.
alter table settings    enable row level security;
alter table connections enable row level security;
alter table jobs        enable row level security;
alter table used_media  enable row level security;

grant usage on schema public to service_role;
grant all privileges on table settings, connections, jobs, used_media to service_role;
