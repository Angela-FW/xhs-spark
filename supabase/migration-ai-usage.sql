-- Free-tier counters for anonymous AI use. Run once in Supabase → SQL Editor.
-- Rows are keyed by opaque HMAC strings built on the server; nothing here is readable by clients.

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
