begin;
-- Apply only to the independent assistant database, after all preceding schema files.
-- Runtime has access to the assistant's own tables, not service_role or BYPASSRLS.
do $$
begin
 if not exists(select 1 from pg_roles where rolname='team_assistant_runtime') then
  create role team_assistant_runtime nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
 end if;
 if exists(select 1 from pg_roles where rolname='team_assistant_runtime' and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolcanlogin or rolinherit or rolreplication)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname='team_assistant_runtime') then
  raise exception 'Unexpected runtime role privileges';
 end if;
end $$;
grant team_assistant_runtime to authenticator;
grant usage on schema public,extensions to team_assistant_runtime;
create table if not exists public.team_assistant_replay (
 id text primary key,
 fingerprint text not null unique check(fingerprint ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now()
);
create index if not exists team_assistant_replay_created_idx on public.team_assistant_replay(created_at);
alter table public.team_assistant_replay enable row level security;
revoke all on public.team_assistant_replay from public,anon,authenticated,service_role,team_assistant_runtime;
grant select,insert,delete on public.team_assistant_replay to team_assistant_runtime;
-- Each policy is scoped to the dedicated server role; this is a single-instance database,
-- not a database role granted to end users. No role access to arbitrary application tables.
do $$
declare t text;
begin
 foreach t in array array['team_assistant_jobs','team_assistant_budget','team_assistant_memory_notes','team_assistant_memory_vectors','team_assistant_memory_budget','team_assistant_memory_summaries','team_assistant_summary_budget','team_assistant_social_profiles','team_assistant_social_budget','team_assistant_instance','team_assistant_replay'] loop
  execute format('drop policy if exists ata_runtime on public.%I',t);
  execute format('create policy ata_runtime on public.%I for all to team_assistant_runtime using (true) with check (true)',t);
  if t='team_assistant_instance' then
   execute format('revoke all on public.%I from team_assistant_runtime',t);
   execute format('grant select,insert on public.%I to team_assistant_runtime',t);
  elsif t<>'team_assistant_replay' then
   execute format('grant select,insert,update,delete on public.%I to team_assistant_runtime',t);
  end if;
 end loop;
end $$;
create or replace function public.team_assistant_enqueue_once(p_id text,p_payload jsonb,p_fingerprint text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_id is null or p_id !~ '^(tg:[0-9]{1,16}|gh:[A-Za-z0-9-]{1,100})$' or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or
 p_payload is null or p_payload->>'policyVersion' is distinct from '3' or
 not exists(select 1 from public.team_assistant_instance b where b.singleton and b.scope=p_payload->>'instanceScope') then
  raise exception 'invalid scoped delivery';
 end if;
 insert into public.team_assistant_replay(id,fingerprint) values(p_id,p_fingerprint) on conflict do nothing;
 if not found then return false; end if;
 insert into public.team_assistant_jobs(id,payload,state) values(p_id,p_payload,case when p_payload->>'archiveOnly'='true' then 'done' else 'pending' end) on conflict do nothing;
 return found;
end $$;
create or replace function public.team_assistant_reap_exhausted()
returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 update public.team_assistant_jobs set state='failed',lease_until=null,lease_token=null
 where attempts>=5 and (state='pending' or (state='running' and (lease_until is null or lease_until<=now())));
 get diagnostics n = row_count;
 return n;
end $$;
revoke execute on function public.team_assistant_enqueue_once(text,jsonb,text),public.team_assistant_reap_exhausted() from public,anon,authenticated,service_role;
grant execute on function public.team_assistant_enqueue_once(text,jsonb,text),public.team_assistant_reap_exhausted() to team_assistant_runtime;
-- Enumerated RPCs; legacy unscoped personal-memory functions are not granted.
grant execute on function public.team_assistant_claim(),public.team_assistant_reserve(int),
 public.team_assistant_bind_instance(text),public.team_assistant_cleanup(int,text),
 public.team_assistant_memory_candidate(text,text),public.team_assistant_memory_reserve(text,int),
 public.team_assistant_summary_reserve(int),public.team_assistant_social_reserve(int),
 public.team_assistant_social_recall(text,text[],text,timestamptz,timestamptz,text),
 public.team_assistant_social_profile_read(text,text[],text),public.team_assistant_social_pending(text,text[]),
 public.team_assistant_social_mark(text,text,text),
 public.team_assistant_private_memory_pending(text,text[],text),
 public.team_assistant_private_memory_recall(text,text,text,text,extensions.vector,text[]),
 public.team_assistant_private_memory_summary_pending(text,text[]),
 public.team_assistant_private_memory_summary_recall(text,text,text)
 to team_assistant_runtime;
revoke execute on function public.team_assistant_memory_pending(text[],text),
 public.team_assistant_memory_recall(text,text,text,extensions.vector,text[]),
 public.team_assistant_memory_notes_recall(text,text),public.team_assistant_memory_summary_pending(text[]),
 public.team_assistant_memory_summary_recall(text,text) from team_assistant_runtime;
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
 -- Keep only delivery IDs and keyed fingerprints for a separate 90-day replay window.
 delete from public.team_assistant_replay where created_at<now()-interval '90 days';
 return true;
end $$;
-- service_role is deliberately not a runtime identity for this dedicated project.
-- Remove earlier migration grants, including the private-memory RPCs.
do $revoke$
declare t text; f record;
begin
 for t in
  select c.relname from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname like 'team_assistant_%' and c.relkind in ('r','p')
 loop
  execute format('revoke all privileges on table public.%I from service_role',t);
 end loop;
 for f in
  select p.oid::regprocedure as signature
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like 'team_assistant_%'
 loop
  execute format('revoke all privileges on function %s from service_role',f.signature);
 end loop;
 for t in
  select c.relname from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname like 'team_assistant_%' and c.relkind='S'
 loop
  execute format('revoke all privileges on sequence public.%I from service_role',t);
 end loop;
end $revoke$;
-- Prevent future objects created by the migration owner from inheriting broad API/service grants.
alter default privileges for role postgres in schema public revoke all on tables from public,anon,authenticated,service_role;
alter default privileges for role postgres in schema public revoke all on sequences from public,anon,authenticated,service_role;
-- PostgreSQL's global PUBLIC EXECUTE default cannot be revoked per-schema.
-- Revoke direct grants to these roles; explicitly revoke PUBLIC on every new public function.
alter default privileges for role postgres in schema public revoke execute on functions from anon,authenticated,service_role;
commit;
