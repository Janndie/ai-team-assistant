begin;
-- Private-only memory RPCs; the actor-only legacy RPCs remain revoked.
create or replace function public.team_assistant_private_memory_pending(p_scope text,p_actors text[],p_model text)
returns table(id text,message text,answer text) language sql stable security invoker set search_path='' as $$
 select j.id,j.payload->>'text',j.answer from public.team_assistant_jobs j
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'audience'='private' and j.payload->>'policyVersion'='3' and j.payload->>'instanceScope'=p_scope and exists(select 1 from public.team_assistant_instance b where b.singleton and b.scope=p_scope) and j.payload->>'actorId'=any(p_actors)
 and public.team_assistant_memory_candidate(j.payload->>'text',j.answer)
 and not exists(select 1 from public.team_assistant_memory_vectors v where v.job_id=j.id and v.model=p_model)
 order by j.created_at,j.id limit 2
$$;
create or replace function public.team_assistant_private_memory_recall(p_scope text,p_actor text,p_query text,p_model text,p_vector extensions.vector,p_exclude text[])
returns table(id text,message text,answer text,created_at timestamptz) language sql stable security invoker set search_path='' as $$
 with terms as (
 select to_tsquery('pg_catalog.russian'::regconfig,coalesce((select string_agg(quote_literal(t),' | ') from unnest(tsvector_to_array(to_tsvector('pg_catalog.russian'::regconfig,left(coalesce(p_query,''),3000)))) as t),'')) as q
 ), ranked as (
 select j.id,j.payload->>'text' as message,j.answer,j.created_at,
 ts_rank(to_tsvector('pg_catalog.russian'::regconfig,coalesce(j.payload->>'text','')||' '||coalesce(j.answer,'')),terms.q) as lexical,
 case when p_vector is not null and v.embedding is not null then 1-(v.embedding operator(extensions.<=>) p_vector) else 0 end as semantic
 from public.team_assistant_jobs j cross join terms
 left join public.team_assistant_memory_vectors v on v.job_id=j.id and v.model=p_model
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'audience'='private' and j.payload->>'policyVersion'='3' and j.payload->>'instanceScope'=p_scope and exists(select 1 from public.team_assistant_instance b where b.singleton and b.scope=p_scope) and j.payload->>'actorId'=p_actor
 and j.id<>all(coalesce(p_exclude,array[]::text[]))
 and public.team_assistant_memory_candidate(j.payload->>'text',j.answer)
 )
 select r.id,r.message,r.answer,r.created_at from ranked r
 where r.lexical>0 or r.semantic>=0.58
 order by (case when r.lexical>0 then 1+least(r.lexical,1) else 0 end)+r.semantic desc,r.created_at desc,r.id limit 6
$$;
create or replace function public.team_assistant_private_memory_summary_pending(p_scope text,p_actors text[])
returns table(id text,actor_id text,message text,answer text,created_at timestamptz) language sql stable security invoker set search_path='' as $$
 with eligible as (
 select j.id,j.payload->>'actorId' actor_id,j.payload->>'text' message,j.answer,j.created_at
 from public.team_assistant_jobs j
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'audience'='private' and j.payload->>'policyVersion'='3' and j.payload->>'instanceScope'=p_scope and exists(select 1 from public.team_assistant_instance b where b.singleton and b.scope=p_scope) and j.payload->>'actorId'=any(p_actors)
 and public.team_assistant_memory_candidate(j.payload->>'text',j.answer)
 and not exists(select 1 from public.team_assistant_memory_summaries s where s.actor_id=j.payload->>'actorId' and j.id=any(s.source_ids))
 ), actor as (select e.actor_id from eligible e group by e.actor_id having count(*)>=12 order by min(e.created_at),e.actor_id limit 1)
 select e.id,e.actor_id,e.message,e.answer,e.created_at from eligible e join actor a on a.actor_id=e.actor_id order by e.created_at,e.id limit 12
$$;
create or replace function public.team_assistant_private_memory_summary_recall(p_scope text,p_actor text,p_query text)
returns setof public.team_assistant_memory_summaries language sql stable security invoker set search_path='' as $$
 with terms as (
 select to_tsquery('pg_catalog.russian'::regconfig,coalesce((select string_agg(quote_literal(t),' | ') from unnest(tsvector_to_array(to_tsvector('pg_catalog.russian'::regconfig,left(coalesce(p_query,''),3000)))) as t),'')) q
 )
 select s.* from public.team_assistant_memory_summaries s cross join terms
 where s.actor_id=p_actor
 and (select count(*) from public.team_assistant_jobs j where j.id=any(s.source_ids) and j.payload->>'actorId'=p_actor and j.state='done' and j.payload->>'audience'='private' and j.payload->>'policyVersion'='3' and j.payload->>'instanceScope'=p_scope and exists(select 1 from public.team_assistant_instance b where b.singleton and b.scope=p_scope))=12
 order by ts_rank(to_tsvector('pg_catalog.russian'::regconfig,s.content),terms.q) desc,s.created_at desc,s.id desc limit 2
$$;
revoke execute on function public.team_assistant_private_memory_pending(text,text[],text),public.team_assistant_private_memory_recall(text,text,text,text,extensions.vector,text[]),public.team_assistant_private_memory_summary_pending(text,text[]),public.team_assistant_private_memory_summary_recall(text,text,text) from public,anon,authenticated;
grant execute on function public.team_assistant_private_memory_pending(text,text[],text),public.team_assistant_private_memory_recall(text,text,text,text,extensions.vector,text[]),public.team_assistant_private_memory_summary_pending(text,text[]),public.team_assistant_private_memory_summary_recall(text,text,text) to service_role;
commit;
