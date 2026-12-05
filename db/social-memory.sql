-- Dedicated team assistant database only. All objects restricted to service_role.
begin;
create table if not exists public.team_assistant_social_profiles (
 source_id text not null references public.team_assistant_jobs(id) on delete cascade,
 scope text not null check(length(scope) between 3 and 100),
 actor_id text not null check(actor_id ~ '^[0-9]+$'),
 kind text not null check(kind in ('fact','preference','agreement','boundary','boundary_clear')),
 topic text not null check(length(topic) between 1 and 80),
 statement text not null check(length(statement) between 1 and 500),
 source_at timestamptz not null,
 primary key(source_id,kind,topic)
);
alter table public.team_assistant_social_profiles enable row level security;
revoke all on public.team_assistant_social_profiles from public,anon,authenticated;
grant select,insert,update,delete on public.team_assistant_social_profiles to service_role;
create index if not exists team_assistant_social_profiles_lookup on public.team_assistant_social_profiles(scope,actor_id,topic,source_at desc);
create index if not exists team_assistant_social_jobs_scope on public.team_assistant_jobs((payload->>'socialScope'),created_at desc) where payload->>'kind'='telegram';
create or replace function public.team_assistant_social_recall(p_scope text,p_actors text[],p_query text,p_from timestamptz,p_before timestamptz,p_target text default null)
returns table(id text,actor_id text,role text,created_at timestamptz,message text,answer text,rank real)
language sql stable security invoker set search_path='' as $$
 with terms as (
 select to_tsquery('pg_catalog.russian'::regconfig,coalesce((select string_agg(quote_literal(t),' | ') from unnest(tsvector_to_array(to_tsvector('pg_catalog.russian'::regconfig,left(coalesce(p_query,''),2000)))) t),'')) q
 ), ranked as (
 select j.id,j.payload->>'actorId' actor_id,j.payload->>'role' role,j.created_at,left(j.payload->>'text',1600) message,
 case when j.answer is not null and j.answer not like '__NO_REPLY__%' then left(j.answer,1600) end answer,
 ts_rank(to_tsvector('pg_catalog.russian'::regconfig,coalesce(j.payload->>'text','')||' '||coalesce(j.answer,'')),terms.q) rank
 from public.team_assistant_jobs j cross join terms
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'socialScope'=p_scope
 and j.payload->>'actorId'=any(p_actors) and (p_target is null or j.payload->>'actorId'=p_target)
 and j.payload->>'socialPrivate' is distinct from 'true'
 and j.created_at<p_before and (p_from is null or j.created_at>=p_from)
 )
 select r.id,r.actor_id,r.role,r.created_at,r.message,r.answer,r.rank from ranked r
 order by case when p_from is not null then 0 else r.rank end desc,r.created_at desc,r.id desc limit 24
$$;
create or replace function public.team_assistant_social_profile_read(p_scope text,p_actors text[],p_query text)
returns table(actor_id text,kind text,topic text,statement text,source_at timestamptz)
language sql stable security invoker set search_path='' as $$
 with latest as (
 select distinct on (f.actor_id,f.topic,case when f.kind in ('boundary','boundary_clear') then 'boundary' else f.kind end)
 f.actor_id,f.kind,f.topic,f.statement,f.source_at
 from public.team_assistant_social_profiles f where f.scope=p_scope and f.actor_id=any(p_actors)
 order by f.actor_id,f.topic,case when f.kind in ('boundary','boundary_clear') then 'boundary' else f.kind end,f.source_at desc,f.source_id desc
 ), numbered as (
 select l.*, row_number() over(partition by l.actor_id,(l.kind='boundary') order by
 ts_rank(to_tsvector('pg_catalog.russian'::regconfig,l.topic||' '||l.statement),plainto_tsquery('pg_catalog.russian'::regconfig,left(coalesce(p_query,''),1000))) desc,l.source_at desc) n
 from latest l where l.kind<>'boundary_clear'
 )
 select n.actor_id,n.kind,n.topic,n.statement,n.source_at from numbered n
 where n.n<=case when n.kind='boundary' then 100 else 8 end
 order by (n.kind='boundary') desc,n.source_at desc
$$;
create or replace function public.team_assistant_social_pending(p_scope text,p_actors text[])
returns table(id text,actor_id text,created_at timestamptz,message text)
language sql stable security invoker set search_path='' as $$
 select j.id,j.payload->>'actorId',j.created_at,left(coalesce(j.payload->>'mediaOriginalText',j.payload->>'text'),1800)
 from public.team_assistant_jobs j
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'socialScope'=p_scope
 and j.payload->>'actorId'=any(p_actors) and j.payload->>'socialPrivate' is distinct from 'true'
 and j.payload->>'socialProcessed' is distinct from 'true'
 order by j.created_at,j.id limit 10
$$;
create or replace function public.team_assistant_social_mark(p_id text,p_scope text,p_actor text)
returns void language sql security invoker set search_path='' as $$
 update public.team_assistant_jobs set payload=jsonb_set(payload,'{socialProcessed}','true'::jsonb,true)
 where id=p_id and state='done' and payload->>'socialScope'=p_scope and payload->>'actorId'=p_actor
$$;
revoke execute on function public.team_assistant_social_recall(text,text[],text,timestamptz,timestamptz,text),public.team_assistant_social_profile_read(text,text[],text),public.team_assistant_social_pending(text,text[]),public.team_assistant_social_mark(text,text,text) from public,anon,authenticated;
grant execute on function public.team_assistant_social_recall(text,text[],text,timestamptz,timestamptz,text),public.team_assistant_social_profile_read(text,text[],text),public.team_assistant_social_pending(text,text[]),public.team_assistant_social_mark(text,text,text) to service_role;
commit;
