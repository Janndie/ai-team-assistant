-- Only the dedicated team assistant project. Additive, idempotent; isolated test database only.
begin;
create extension if not exists vector with schema extensions;
create table if not exists public.team_assistant_memory_notes (
 id text primary key, actor_id text not null check(actor_id ~ '^[0-9]+$'),
 scope text not null check(scope in ('personal','shared')),
 content text not null check(char_length(content) between 1 and 1500),
 created_at timestamptz not null default now()
);
create table if not exists public.team_assistant_memory_vectors (
 job_id text not null references public.team_assistant_jobs(id) on delete cascade,
 model text not null, embedding extensions.vector(768) not null,
 primary key(job_id,model)
);
create table if not exists public.team_assistant_memory_budget (
 day date not null, bucket text not null check(bucket in ('query','index')),
 used int not null default 0, primary key(day,bucket)
);
alter table public.team_assistant_memory_notes enable row level security;
alter table public.team_assistant_memory_vectors enable row level security;
alter table public.team_assistant_memory_budget enable row level security;
revoke all on public.team_assistant_memory_notes,public.team_assistant_memory_vectors,public.team_assistant_memory_budget from public,anon,authenticated;
grant select,insert,update,delete on public.team_assistant_memory_notes,public.team_assistant_memory_vectors,public.team_assistant_memory_budget to service_role;
create index if not exists team_assistant_memory_notes_actor on public.team_assistant_memory_notes(actor_id,created_at desc);
create index if not exists team_assistant_memory_jobs_actor on public.team_assistant_jobs((payload->>'actorId'),created_at desc) where state='done' and payload->>'kind'='telegram';
-- Command messages are deliberately excluded from retrieval and vector backfill.
create or replace function public.team_assistant_memory_candidate(p_text text,p_answer text)
returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(p_text,'') <> '' and coalesce(p_answer,'') <> ''
 and left(p_answer,12) <> '__NO_REPLY__'
 and p_text !~* '^[[:space:]]*(/(memory|remember(_shared)?|forget)(@[^[:space:]]+)?([[:space:]]|$)|запомни([[:space:]:]|$))'
$$;
create or replace function public.team_assistant_memory_pending(p_actors text[],p_model text)
returns table(id text,message text,answer text) language sql stable security invoker set search_path='' as $$
 select j.id,j.payload->>'text',j.answer from public.team_assistant_jobs j
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'actorId'=any(p_actors)
 and public.team_assistant_memory_candidate(j.payload->>'text',j.answer)
 and not exists(select 1 from public.team_assistant_memory_vectors v where v.job_id=j.id and v.model=p_model)
 order by j.created_at,j.id limit 2
$$;
create or replace function public.team_assistant_memory_recall(p_actor text,p_query text,p_model text,p_vector extensions.vector,p_exclude text[])
returns table(id text,message text,answer text,created_at timestamptz) language sql stable security invoker set search_path='' as $$
 with terms as (
 select to_tsquery('pg_catalog.russian'::regconfig,coalesce((select string_agg(quote_literal(t),' | ') from unnest(tsvector_to_array(to_tsvector('pg_catalog.russian'::regconfig,left(coalesce(p_query,''),3000)))) as t),'')) as q
 ), ranked as (
 select j.id,j.payload->>'text' as message,j.answer,j.created_at,
 ts_rank(to_tsvector('pg_catalog.russian'::regconfig,coalesce(j.payload->>'text','')||' '||coalesce(j.answer,'')),terms.q) as lexical,
 case when p_vector is not null and v.embedding is not null then 1-(v.embedding operator(extensions.<=>) p_vector) else 0 end as semantic
 from public.team_assistant_jobs j cross join terms
 left join public.team_assistant_memory_vectors v on v.job_id=j.id and v.model=p_model
 where j.state='done' and j.payload->>'kind'='telegram' and j.payload->>'actorId'=p_actor
 and j.id<>all(coalesce(p_exclude,array[]::text[]))
 and public.team_assistant_memory_candidate(j.payload->>'text',j.answer)
 )
 select r.id,r.message,r.answer,r.created_at from ranked r
 where r.lexical>0 or r.semantic>=0.58
 order by (case when r.lexical>0 then 1+least(r.lexical,1) else 0 end)+r.semantic desc,r.created_at desc,r.id limit 6
$$;
create or replace function public.team_assistant_memory_reserve(p_bucket text,p_limit int)
returns boolean language plpgsql security invoker set search_path='' as $$
declare n int; begin
 if p_bucket not in ('query','index') or p_limit<1 or p_limit>1000 then return false; end if;
 insert into public.team_assistant_memory_budget(day,bucket,used) values((now() at time zone 'UTC')::date,p_bucket,1)
 on conflict(day,bucket) do update set used=team_assistant_memory_budget.used+1 where team_assistant_memory_budget.used<p_limit returning used into n;
 return n is not null;
end; $$;
revoke execute on function public.team_assistant_memory_candidate(text,text),public.team_assistant_memory_pending(text[],text),public.team_assistant_memory_recall(text,text,text,extensions.vector,text[]),public.team_assistant_memory_reserve(text,int) from public,anon,authenticated;
grant execute on function public.team_assistant_memory_candidate(text,text),public.team_assistant_memory_pending(text[],text),public.team_assistant_memory_recall(text,text,text,extensions.vector,text[]),public.team_assistant_memory_reserve(text,int) to service_role;
commit;
