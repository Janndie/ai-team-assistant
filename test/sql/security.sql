-- CI fixtures only: run against a new disposable PostgreSQL instance.
\set ON_ERROR_STOP on
do $$
declare t record; f record; r text;
begin
 for t in select c.oid,c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'team_assistant_%' loop
  if not t.relrowsecurity then raise exception 'RLS missing: %',t.relname; end if;
  foreach r in array array['anon','authenticated'] loop
   if has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE') then raise exception 'unexpected table access: % %',r,t.relname; end if;
  end loop;
 end loop;
 for f in select p.oid,p.proname,p.prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'team_assistant_%' loop
  if f.prosecdef then raise exception 'unexpected security definer: %',f.proname; end if;
  foreach r in array array['anon','authenticated'] loop
   if has_function_privilege(r,f.oid,'EXECUTE') then raise exception 'unexpected RPC access: % %',r,f.proname; end if;
  end loop;
 end loop;
 if has_function_privilege('service_role','public.team_assistant_memory_recall(text,text,text,extensions.vector,text[])','EXECUTE') or
    has_function_privilege('service_role','public.team_assistant_memory_notes_recall(text,text)','EXECUTE') or
    has_function_privilege('service_role','public.team_assistant_memory_summary_recall(text,text)','EXECUTE') then
    raise exception 'legacy personal recall remains available';
 end if;
 if has_table_privilege('service_role','public.team_assistant_instance','UPDATE,DELETE') then raise exception 'instance binding can be changed'; end if;
end $$;

set role team_assistant_runtime;
do $$
declare scope_a text:=repeat('a',64); scope_b text:=repeat('b',64);
begin
 if public.team_assistant_bind_instance(scope_a) is distinct from true then raise exception 'initial binding failed'; end if;
 if public.team_assistant_bind_instance(scope_a) is distinct from true then raise exception 'same instance failed'; end if;
 if public.team_assistant_bind_instance(scope_b) is distinct from false then raise exception 'rebind was allowed'; end if;
 begin
  perform public.team_assistant_cleanup(30,scope_b);
  raise exception 'wrong scope cleanup was allowed';
 exception when raise_exception then
  if sqlerrm <> 'invalid cleanup scope or retention' then raise; end if;
 end;
end $$;
insert into public.team_assistant_jobs(id,payload,state,created_at,answer,lease_until) values
 ('tg:1','{"kind":"telegram","actorId":"11","socialScope":"-1:2","text":"old synthetic"}','done',now()-interval '31 days','old answer',null),
 ('tg:2','{"kind":"telegram","actorId":"11","socialScope":"-1:2","text":"current synthetic"}','done',now()-interval '1 day','current answer',null),
 ('tg:3','{}','running',now()-interval '31 days',null,now()+interval '10 minutes'),
 ('tg:4','{}','running',now()-interval '31 days',null,now()-interval '10 minutes'),
 ('tg:5','{"kind":"telegram","actorId":"11","socialScope":"-1:2","socialPrivate":true,"text":"blocked-private-fixture"}','done',now()-interval '1 day','private-fixture',null),
 ('tg:6','{"kind":"telegram","actorId":"11","socialScope":"-1:3","text":"foreign-scope-fixture"}','done',now()-interval '1 day','foreign answer',null);
insert into public.team_assistant_memory_notes(id,actor_id,scope,content,created_at) values
 ('tg:1','11','shared','old note',now()-interval '31 days'),
 ('tg:2','11','shared','current note',now()-interval '1 day');
insert into public.team_assistant_social_profiles(source_id,scope,actor_id,kind,topic,statement,source_at)
 values ('tg:1','-1:2','11','fact','fixture','old fixture',now()-interval '31 days');
insert into public.team_assistant_memory_vectors(job_id,model,embedding)
 values ('tg:1','synthetic',array_fill(1::real,array[768])::extensions.vector);
insert into public.team_assistant_memory_summaries(id,actor_id,source_ids,content)
 values ('summary-fixture','11',array_fill('tg:1'::text,array[12]),'derived summary');
insert into public.team_assistant_social_budget(day,used) values(current_date-31,1);
do $$
begin
 if public.team_assistant_cleanup(30,repeat('a',64)) is distinct from true then raise exception 'cleanup failed'; end if;
 if exists(select 1 from public.team_assistant_jobs where id in ('tg:1','tg:4')) then raise exception 'expired jobs survived'; end if;
 if (select count(*) from public.team_assistant_jobs where id in ('tg:2','tg:3'))<>2 then raise exception 'recent or leased job deleted'; end if;
 if exists(select 1 from public.team_assistant_memory_notes where id='tg:1') or not exists(select 1 from public.team_assistant_memory_notes where id='tg:2') then raise exception 'note retention wrong'; end if;
 if exists(select 1 from public.team_assistant_memory_vectors where job_id='tg:1') or exists(select 1 from public.team_assistant_social_profiles where source_id='tg:1') or exists(select 1 from public.team_assistant_memory_summaries where id='summary-fixture') then raise exception 'derived data survived'; end if;
 if exists(select 1 from public.team_assistant_social_budget where day=current_date-31) then raise exception 'expired budget survived'; end if;
 if exists(select 1 from public.team_assistant_social_recall('-1:2',array['11'],'fixture',now()-interval '2 days',now(),null) where id in ('tg:5','tg:6')) then raise exception 'private or foreign scope history leaked'; end if;
 if not exists(select 1 from public.team_assistant_social_recall('-1:2',array['11'],'synthetic',now()-interval '2 days',now(),null) where id='tg:2') then raise exception 'valid shared history missing'; end if;
 if public.team_assistant_reserve(1) is distinct from true or public.team_assistant_reserve(1) is distinct from false then raise exception 'budget not enforced'; end if;
end $$;
reset role;
select 'isolated database security checks passed' as result;
