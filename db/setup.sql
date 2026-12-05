-- Separate project only. Do not apply to any existing application database.
create table if not exists public.team_assistant_jobs (
 id text primary key, payload jsonb not null, state text not null default 'pending' check(state in ('pending','running','done','failed')), attempts int not null default 0, available_at timestamptz not null default now(), lease_until timestamptz, lease_token uuid, created_at timestamptz not null default now(), answer text
);
create index if not exists team_assistant_pending_idx on public.team_assistant_jobs(state,available_at,created_at);
create table if not exists public.team_assistant_budget (day date primary key, used int not null default 0);
alter table public.team_assistant_jobs enable row level security;
alter table public.team_assistant_budget enable row level security;
revoke all on public.team_assistant_jobs,public.team_assistant_budget from anon,authenticated,public;
grant select,insert,update,delete on public.team_assistant_jobs,public.team_assistant_budget to service_role;
create or replace function public.team_assistant_claim() returns setof public.team_assistant_jobs language sql security invoker set search_path='' as $$
 update public.team_assistant_jobs set state='running',attempts=attempts+1,lease_until=now()+interval '20 minutes',lease_token=gen_random_uuid()
 where id=(select id from public.team_assistant_jobs where attempts<5 and available_at<=now() and (state='pending' or (state='running' and lease_until<now())) order by created_at for update skip locked limit 1) returning *;
$$;
create or replace function public.team_assistant_reserve(p_limit int) returns boolean language plpgsql security invoker set search_path='' as $$
declare n int; begin
 insert into public.team_assistant_budget(day,used) values((now() at time zone 'UTC')::date,1) on conflict(day) do update set used=team_assistant_budget.used+1 where team_assistant_budget.used<p_limit returning used into n;
 return n is not null; end; $$;
revoke execute on function public.team_assistant_claim(),public.team_assistant_reserve(int) from public,anon,authenticated;
grant execute on function public.team_assistant_claim(),public.team_assistant_reserve(int) to service_role;
