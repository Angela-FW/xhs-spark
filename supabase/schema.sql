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

notify pgrst, 'reload schema';
