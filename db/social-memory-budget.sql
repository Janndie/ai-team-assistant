begin;
create table if not exists public.team_assistant_social_budget (
 day date primary key, used integer not null check(used>=0)
);
alter table public.team_assistant_social_budget enable row level security;
revoke all on public.team_assistant_social_budget from public,anon,authenticated;
grant select,insert,update,delete on public.team_assistant_social_budget to service_role;
create or replace function public.team_assistant_social_reserve(p_limit int) returns boolean language plpgsql security invoker set search_path='' as $$
declare n int; begin
 if p_limit is null or p_limit<1 or p_limit>100 then return false; end if;
 insert into public.team_assistant_social_budget(day,used) values((now() at time zone 'UTC')::date,1)
 on conflict(day) do update set used=team_assistant_social_budget.used+1 where team_assistant_social_budget.used<p_limit returning used into n;
 return n is not null;
end $$;
revoke execute on function public.team_assistant_social_reserve(int) from public,anon,authenticated;
grant execute on function public.team_assistant_social_reserve(int) to service_role;
commit;