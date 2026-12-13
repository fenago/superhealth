-- Super Health AI: per-person daily question counter for the ai-answer Edge Function.
-- Counts only: no question or answer text is ever stored. Rows go when the account is deleted.
-- RLS is on with no policies, so only the service role (the Edge Function) can read or write it.

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default ((now() at time zone 'utc')::date),
  n integer not null default 0,
  primary key (user_id, day)
);

alter table public.ai_usage enable row level security;

-- Atomically count one question. Returns the new count, or -1 when today's limit is already reached.
create or replace function public.ai_usage_bump (p_user uuid, p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v integer;
begin
  insert into public.ai_usage (user_id, day, n)
  values (p_user, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day) do update
    set n = public.ai_usage.n + 1
    where public.ai_usage.n < p_limit
  returning n into v;
  return coalesce(v, -1);
end;
$$;

revoke all on function public.ai_usage_bump (uuid, integer) from public, anon, authenticated;
grant execute on function public.ai_usage_bump (uuid, integer) to service_role;

-- Old counters are not needed after a week.
create or replace function public.ai_usage_prune ()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.ai_usage where day < (now() at time zone 'utc')::date - 7;
$$;
revoke all on function public.ai_usage_prune () from public, anon, authenticated;
