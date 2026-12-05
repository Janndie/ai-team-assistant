-- Second additive migration, after db/memory.sql; only the team assistant project.
begin;
create table if not exists public.team_assistant_memory_summaries (
 id text primary key, actor_id text not null check(actor_id ~ '^[0-9]+$'),
 source_ids text[] not null check(cardinality(source_ids)=12),
 content text not null check(char_length(content) between 1 and 2000),
 created_at timestamptz not null default now()
);
create table if not exists public.team_assistant_summary_budget (
 day date primary key, used int not null default 0
);
alter table public.team_assistant_memory_summaries enable row level security;
alter table public.team_assistant_summary_budget enable row level security;
revoke all on public.team_assistant_memory_summaries,public.team_assistant_summary_budget from public,anon,authenticated;
grant select,insert,update,delete on public.team_assistant_memory_summaries,public.team_assistant_summary_budget to service_role;
create index if not exists team_assistant_memory_summary_actor on public.team_assistant_memory_summaries(actor_id,created_at desc);
create or replace function public.team_assistant_memory_notes_recall(p_actor text,p_query text)
returns setof public.team_assistant_memory_notes language sql stable security invoker set search_path='' as $$
 with terms as (
 select to_tsquery('pg_catalog.russian'::regconfig,coalesce((select string_agg(quote_literal(t),' | ') from unnest(tsvector_to_array(to_tsvector('pg_catalog.russian'::regconfig,left(coalesce(p_query,''),3000)))) as t),'')) q
 )
 select n.* from public.team_assistant_memory_notes n cross join terms
 where n.actor_id=p_actor or n.scope='shared'
 order by ts_rank(to_tsvector('pg_catalog.russian'::regconfig,n.content),terms.q) desc,n.created_at desc,n.id desc limit 8
$$;
create or replace function public.team_assistant_memory_summary_pending(p_actors text[])
returns table(id text,actor_id text,message text,answer text,created_at timestamptz) language sql stable security invoker set search_path='' as $$
 with eligible as (
 select j.id,j.payload->>'actorId' actor_id,j.payload->>'text' message,j.answer,j.created_at
 from public.team_assistant_jobs j
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'actorId'=any(p_actors)
 and public.team_assistant_memory_candidate(j.payload->>'text',j.answer)
 and not exists(select 1 from public.team_assistant_memory_summaries s where s.actor_id=j.payload->>'actorId' and j.id=any(s.source_ids))
 ), actor as (select e.actor_id from eligible e group by e.actor_id having count(*)>=12 order by min(e.created_at),e.actor_id limit 1)
 select e.id,e.actor_id,e.message,e.answer,e.created_at from eligible e join actor a on a.actor_id=e.actor_id order by e.created_at,e.id limit 12
$$;
create or replace function public.team_assistant_memory_summary_recall(p_actor text,p_query text)
returns setof public.team_assistant_memory_summaries language sql stable security invoker set search_path='' as $$
 with terms as (
 select to_tsquery('pg_catalog.russian'::regconfig,coalesce((select string_agg(quote_literal(t),' | ') from unnest(tsvector_to_array(to_tsvector('pg_catalog.russian'::regconfig,left(coalesce(p_query,''),3000)))) as t),'')) q
 )
 select s.* from public.team_assistant_memory_summaries s cross join terms
 where s.actor_id=p_actor
 and (select count(*) from public.team_assistant_jobs j where j.id=any(s.source_ids) and j.payload->>'actorId'=p_actor and j.state='done')=12
 order by ts_rank(to_tsvector('pg_catalog.russian'::regconfig,s.content),terms.q) desc,s.created_at desc,s.id desc limit 2
$$;
create or replace function public.team_assistant_summary_reserve(p_limit int)
returns boolean language plpgsql security invoker set search_path='' as $$
declare n int; begin
 if p_limit<1 or p_limit>20 then return false; end if;
 insert into public.team_assistant_summary_budget(day,used) values((now() at time zone 'UTC')::date,1)
 on conflict(day) do update set used=team_assistant_summary_budget.used+1 where team_assistant_summary_budget.used<p_limit returning used into n;
 return n is not null;
end; $$;
revoke execute on function public.team_assistant_memory_notes_recall(text,text),public.team_assistant_memory_summary_pending(text[]),public.team_assistant_memory_summary_recall(text,text),public.team_assistant_summary_reserve(int) from public,anon,authenticated;
grant execute on function public.team_assistant_memory_notes_recall(text,text),public.team_assistant_memory_summary_pending(text[]),public.team_assistant_memory_summary_recall(text,text),public.team_assistant_summary_reserve(int) to service_role;
commit;
