-- If planner_state / user_cover_keys already exist, run this once in SQL Editor
-- so generated covers can sync per user (RLS: each user only sees own rows).

create table if not exists public.user_covers (
  user_id uuid not null references auth.users (id) on delete cascade,
  post_id text not null,
  mime text not null default 'image/jpeg',
  data text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

alter table public.user_covers enable row level security;

drop policy if exists "Users manage own covers" on public.user_covers;
create policy "Users manage own covers"
  on public.user_covers
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
