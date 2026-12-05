begin;
create or replace function public.team_assistant_social_recall(p_scope text,p_actors text[],p_query text,p_from timestamptz,p_before timestamptz,p_target text default null)
returns table(id text,actor_id text,role text,created_at timestamptz,message text,answer text,rank real)
language sql stable security invoker set search_path='' as $$
 with terms as (
 select to_tsquery('pg_catalog.russian'::regconfig,coalesce((select string_agg(quote_literal(t),' | ') from unnest(tsvector_to_array(to_tsvector('pg_catalog.russian'::regconfig,left(coalesce(p_query,''),2000)))) t),'')) q
 ), ranked as (
 select j.id,j.payload->>'actorId' actor_id,j.payload->>'role' role,j.created_at,left(j.payload->>'text',1600) message,
 case when j.payload->>'socialAnswerPrivate' is distinct from 'true' and j.answer is not null and left(j.answer,12)<>'__NO_REPLY__' then left(j.answer,1600) end answer,
 ts_rank(to_tsvector('pg_catalog.russian'::regconfig,coalesce(j.payload->>'text','')||' '||case when j.payload->>'socialAnswerPrivate' is distinct from 'true' then coalesce(j.answer,'') else '' end),terms.q) rank
 from public.team_assistant_jobs j cross join terms
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'socialScope'=p_scope
 and j.payload->>'actorId'=any(p_actors) and (p_target is null or j.payload->>'actorId'=p_target)
 and j.payload->>'socialPrivate' is distinct from 'true'
 and j.created_at<p_before and (p_from is null or j.created_at>=p_from)
 )
 select r.id,r.actor_id,r.role,r.created_at,r.message,r.answer,r.rank from ranked r
 order by case when p_from is not null then 0 else r.rank end desc,r.created_at desc,r.id desc limit 24
$$;

revoke execute on function public.team_assistant_social_recall(text,text[],text,timestamptz,timestamptz,text) from public,anon,authenticated;
grant execute on function public.team_assistant_social_recall(text,text[],text,timestamptz,timestamptz,text) to service_role;
commit;
