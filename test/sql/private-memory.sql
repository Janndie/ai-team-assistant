-- Additional synthetic fixtures for the private self-hosted memory boundary.
\set ON_ERROR_STOP on
set role team_assistant_runtime;
insert into public.team_assistant_jobs(id,payload,state,answer)
values
 ('tg:101',jsonb_build_object('kind','telegram','actorId','11','audience','private','policyVersion',3,'instanceScope',repeat('a',64),'text','private synthetic alpha'),'done','private answer alpha'),
 ('tg:102',jsonb_build_object('kind','telegram','actorId','22','audience','private','policyVersion',3,'instanceScope',repeat('a',64),'text','private synthetic beta'),'done','private answer beta'),
 ('tg:103',jsonb_build_object('kind','telegram','actorId','11','audience','shared','policyVersion',3,'instanceScope',repeat('a',64),'socialScope','-1:2','text','shared synthetic gamma'),'done','shared answer gamma'),
 ('tg:104',jsonb_build_object('kind','telegram','actorId','11','audience','private','policyVersion',3,'instanceScope',repeat('b',64),'text','foreign synthetic delta'),'done','foreign answer delta'),
 ('tg:105',jsonb_build_object('kind','telegram','actorId','11','audience','private','policyVersion',2,'instanceScope',repeat('a',64),'text','legacy synthetic epsilon'),'done','legacy answer epsilon');
do $$
declare scope_a text:=repeat('a',64);
begin
 if exists(select 1 from public.team_assistant_private_memory_recall(scope_a,'11','synthetic','test',null,array[]::text[]) where id<>'tg:101') then raise exception 'private recall crossed boundary'; end if;
 if not exists(select 1 from public.team_assistant_private_memory_recall(scope_a,'11','synthetic','test',null,array[]::text[]) where id='tg:101') then raise exception 'own private recall missing'; end if;
 if exists(select 1 from public.team_assistant_private_memory_recall(repeat('b',64),'11','synthetic','test',null,array[]::text[])) then raise exception 'foreign instance recall'; end if;
 if exists(select 1 from public.team_assistant_private_memory_pending(scope_a,array['11'],'test') where id<>'tg:101') then raise exception 'private indexing crossed boundary'; end if;
 if not exists(select 1 from public.team_assistant_private_memory_pending(scope_a,array['11'],'test') where id='tg:101') then raise exception 'private indexing missing'; end if;
 if exists(select 1 from public.team_assistant_social_recall('-1:2',array['11','22'],'synthetic',now()-interval '2 days',now()+interval '1 minute',null) where id in ('tg:101','tg:102','tg:104','tg:105')) then raise exception 'private content in social recall'; end if;
 if not exists(select 1 from public.team_assistant_social_recall('-1:2',array['11'],'synthetic',now()-interval '2 days',now()+interval '1 minute',null) where id='tg:103') then raise exception 'shared content missing'; end if;
end $$;
reset role;
select 'private scoped memory checks passed' as result;
