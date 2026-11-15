-- Run against the isolated local fixture database, never against production.
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$ begin
 if (public.get_my_progress()->>'points')::int<>50 then raise exception 'welcome missing'; end if;
 if (public.get_my_progress()->>'points')::int<>50 then raise exception 'welcome duplicated'; end if;
 if has_function_privilege('authenticated','public.award_progress_event(uuid,text,text)','execute') then raise exception 'unsafe award access'; end if;
 if has_function_privilege('anon','public.complete_route_session(uuid)','execute') then raise exception 'anonymous completion access'; end if;
end $$;
select public.begin_route_session('10000000-0000-0000-0000-000000000001',41,2,1500);
update public.route_sessions set started_at=now()-interval '5 minutes';
do $$ begin
 begin
  perform public.complete_route_session('10000000-0000-0000-0000-000000000001');
  raise exception 'accepted missing GPS';
 exception when others then if sqlerrm<>'fresh accurate location required' then raise; end if; end;
end $$;
insert into public.locations(user_id,lat,lng,accuracy) values(auth.uid(),42,2,10);
do $$ begin
 begin
  perform public.complete_route_session('10000000-0000-0000-0000-000000000001');
  raise exception 'accepted remote destination';
 exception when others then if sqlerrm<>'destination not reached' then raise; end if; end;
end $$;
update public.locations set lat=41;
do $$ declare result jsonb; begin
 result:=public.complete_route_session('10000000-0000-0000-0000-000000000001');
 if (result->>'awarded')::int<>25 or (result->>'routes')::int<>1 or (result->>'points')::int<>75 then raise exception 'completion failed %',result; end if;
 result:=public.complete_route_session('10000000-0000-0000-0000-000000000001');
 if (result->>'awarded')::int<>0 or (result->>'newCompletion')::boolean then raise exception 'duplicate award'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$ begin
 begin
  perform public.complete_route_session('10000000-0000-0000-0000-000000000001');
  raise exception 'cross account completion';
 exception when others then if sqlerrm<>'route not found' then raise; end if; end;
end $$;
set local role authenticated;
do $$ begin
 if exists(select 1 from public.route_sessions) then raise exception 'RLS exposed other account'; end if;
 begin
  insert into public.reward_events(user_id,action,source_id,points) values(auth.uid(),'welcome','cheat',1000);
  raise exception 'client can award';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.role','service_role',true);
insert into public.danger_zones(reporter_id,verified_at) values(auth.uid(),now());
update public.reward_rules set points=17,daily_limit=1 where action='community_contribution';
do $$ begin
 if public.award_progress_event(auth.uid(),'community_contribution','a')<>17 then raise exception 'configuration not used'; end if;
 if public.award_progress_event(auth.uid(),'community_contribution','b')<>0 then raise exception 'daily cap bypass'; end if;
 if (public.get_my_progress()->>'reports')::int<>1 then raise exception 'verified report not awarded'; end if;
end $$;
insert into public.route_sessions(id,user_id,destination_lat,destination_lng,distance_m,started_at,completed_at)
select gen_random_uuid(),auth.uid(),41,2,1000,now()-interval '1 day',now()-interval '1 day' from generate_series(1,10);
do $$ begin
 if not exists(select 1 from jsonb_array_elements(public.get_my_progress()->'badges') b where b->>'id'='first_steps' and (b->>'unlocked')::boolean) then raise exception 'badge threshold failed'; end if;
end $$;
rollback;
