-- Run once in Supabase → SQL Editor (free project is enough).
-- Per-user cloud backup for 重启笔记 (RLS: each user only sees own row).

create table if not exists public.planner_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.planner_state enable row level security;

grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on table public.planner_state to authenticated, service_role;

drop policy if exists "Users manage own planner state" on public.planner_state;
create policy "Users manage own planner state"
  on public.planner_state
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

do $$
begin
  execute 'alter publication supabase_realtime add table public.planner_state';
exception
  when duplicate_object then null;
end $$;

-- Per-user AI keys (cover + Workers AI text). Never shared across accounts.
create table if not exists public.user_cover_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  provider text not null default 'siliconflow',
  cloudflare_account_id text not null default '',
  cloudflare_token text not null default '',
  siliconflow_key text not null default '',
  pollinations_key text not null default '',
  configured_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.user_cover_keys enable row level security;

grant select, insert, update, delete on table public.user_cover_keys to authenticated, service_role;

drop policy if exists "Users manage own cover keys" on public.user_cover_keys;
create policy "Users manage own cover keys"
  on public.user_cover_keys
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Generated cover images (one row per user + post). Bytes stay out of planner_state.
create table if not exists public.user_covers (
  user_id uuid not null references auth.users (id) on delete cascade,
  post_id text not null,
  mime text not null default 'image/jpeg',
  data text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

alter table public.user_covers enable row level security;

grant select, insert, update, delete on table public.user_covers to authenticated, service_role;

drop policy if exists "Users manage own covers" on public.user_covers;
create policy "Users manage own covers"
  on public.user_covers
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Free-tier counters for anonymous AI use (see migration-ai-usage.sql).
create table if not exists public.ai_usage (
  key text primary key,
  used integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.ai_usage enable row level security;
revoke all on table public.ai_usage from public, anon, authenticated;

-- Atomically take one use. allowed=false when the key is already at p_limit.
create or replace function public.consume_ai_quota(p_key text, p_limit integer)
returns table (allowed boolean, used_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v integer;
begin
  insert into public.ai_usage (key, used) values (p_key, 0) on conflict (key) do nothing;
  update public.ai_usage u
     set used = u.used + 1, updated_at = now()
   where u.key = p_key and u.used < p_limit
  returning u.used into v;
  if v is null then
    return query select false, (select a.used from public.ai_usage a where a.key = p_key);
  else
    return query select true, v;
  end if;
end;
$$;

-- Give a use back when the model call failed, so retries do not eat the quota.
create or replace function public.release_ai_quota(p_key text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ai_usage set used = greatest(used - 1, 0), updated_at = now() where key = p_key;
$$;

-- Read-only: how many uses this key has taken.
create or replace function public.peek_ai_quota(p_key text)
returns integer
language sql
security definer
set search_path = public
as $$
  select coalesce((select used from public.ai_usage where key = p_key), 0);
$$;

revoke all on function public.consume_ai_quota(text, integer) from public;
revoke all on function public.release_ai_quota(text) from public;
revoke all on function public.peek_ai_quota(text) from public;
grant execute on function public.consume_ai_quota(text, integer) to anon, authenticated, service_role;
grant execute on function public.release_ai_quota(text) to anon, authenticated, service_role;
grant execute on function public.peek_ai_quota(text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
