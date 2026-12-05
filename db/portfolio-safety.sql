begin;
-- Apply after all other schema files, only in a separate empty test database.
-- A database is bound once; do not rebind or reuse it for another audience.
create table if not exists public.team_assistant_instance (
 singleton boolean primary key default true check(singleton),
 scope text not null check(scope ~ '^[a-f0-9]{64}$')
);
alter table public.team_assistant_instance enable row level security;
revoke all on public.team_assistant_instance from public,anon,authenticated,service_role;
grant select,insert on public.team_assistant_instance to service_role;
create or replace function public.team_assistant_bind_instance(p_scope text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare existing text;
begin
 if p_scope is null or p_scope !~ '^[a-f0-9]{64}$' then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(674103298);
 select scope into existing from public.team_assistant_instance where singleton;
 if existing is not null then return existing=p_scope; end if;
 if exists(select 1 from public.team_assistant_jobs) or
    exists(select 1 from public.team_assistant_memory_notes) or
    exists(select 1 from public.team_assistant_memory_vectors) or
    exists(select 1 from public.team_assistant_memory_summaries) or
    exists(select 1 from public.team_assistant_social_profiles) then return false; end if;
 insert into public.team_assistant_instance(singleton,scope) values(true,p_scope);
 return true;
end $$;
create or replace function public.team_assistant_cleanup(p_days int,p_scope text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare cutoff timestamptz;
begin
 if p_days is null or p_days<1 or p_days>30 or not exists(select 1 from public.team_assistant_instance where singleton and scope=p_scope) then
  raise exception 'invalid cleanup scope or retention';
 end if;
 cutoff:=now()-pg_catalog.make_interval(days=>p_days);
 delete from public.team_assistant_memory_summaries s where s.created_at<cutoff or exists(select 1 from public.team_assistant_jobs j where j.id=any(s.source_ids) and j.created_at<cutoff and (j.state<>'running' or j.lease_until<now()));
 delete from public.team_assistant_memory_notes where created_at<cutoff;
 -- The foreign keys cascade to vectors and social profiles.
 delete from public.team_assistant_jobs where created_at<cutoff and (state<>'running' or lease_until<now());
 delete from public.team_assistant_budget where day<cutoff::date;
 delete from public.team_assistant_memory_budget where day<cutoff::date;
 delete from public.team_assistant_summary_budget where day<cutoff::date;
 delete from public.team_assistant_social_budget where day<cutoff::date;
 return true;
end $$;
revoke execute on function public.team_assistant_bind_instance(text),public.team_assistant_cleanup(int,text) from public,anon,authenticated;
grant execute on function public.team_assistant_bind_instance(text),public.team_assistant_cleanup(int,text) to service_role;

-- Shared-topic runtime cannot call legacy actor-only personal recall or indexing RPCs.
revoke execute on function public.team_assistant_memory_pending(text[],text),public.team_assistant_memory_recall(text,text,text,extensions.vector,text[]),public.team_assistant_memory_notes_recall(text,text),public.team_assistant_memory_summary_pending(text[]),public.team_assistant_memory_summary_recall(text,text) from service_role;
grant delete on public.team_assistant_social_budget to service_role;
commit;
