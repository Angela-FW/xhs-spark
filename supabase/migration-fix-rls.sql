-- Run once in SQL Editor if login shows「云端权限不足」.
-- Recreates RLS policies and grants for authenticated users.

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on table public.planner_state to authenticated, service_role;
grant select, insert, update, delete on table public.user_cover_keys to authenticated, service_role;
grant select, insert, update, delete on table public.user_covers to authenticated, service_role;

alter table public.planner_state enable row level security;
alter table public.user_cover_keys enable row level security;
alter table public.user_covers enable row level security;

drop policy if exists "Users manage own planner state" on public.planner_state;
create policy "Users manage own planner state"
  on public.planner_state
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users manage own cover keys" on public.user_cover_keys;
create policy "Users manage own cover keys"
  on public.user_cover_keys
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users manage own covers" on public.user_covers;
create policy "Users manage own covers"
  on public.user_covers
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

notify pgrst, 'reload schema';
