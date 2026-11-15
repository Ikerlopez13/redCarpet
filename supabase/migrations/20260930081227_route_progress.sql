-- Additive progress ledger. Existing GreenCarpet starts are not converted into completions.
create table public.reward_rules (
 action text primary key,
 points integer not null check(points between 0 and 10000),
 daily_limit integer not null check(daily_limit between 1 and 1000),
 enabled boolean not null default true
);
insert into public.reward_rules values ('welcome',50,1,true),('route_completed',25,20,true),('report_verified',10,10,true),('community_contribution',10,10,true);
create table public.reward_badges (
 id text primary key, routes_required integer not null unique check(routes_required>=0), icon text not null
);
insert into public.reward_badges values ('welcome',0,'🎉'),('first_steps',10,'🥉'),('explorer',30,'🥈'),('contributor',50,'🏅'),('reference',100,'🏆'),('advanced',250,'⭐'),('superior',500,'👑');
create table public.reward_events (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 action text not null references public.reward_rules(action), source_id text not null,
 points integer not null check(points>=0), created_at timestamptz not null default now(),
 unique(user_id,action,source_id)
);
create index reward_events_user_date on public.reward_events(user_id,created_at);
create table public.route_sessions (
 id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
 destination_lat double precision not null check(destination_lat between -90 and 90),
 destination_lng double precision not null check(destination_lng between -180 and 180),
 distance_m double precision not null check(distance_m between 100 and 1000000),
 started_at timestamptz not null default now(), completed_at timestamptz
);
create index route_sessions_user on public.route_sessions(user_id,started_at);
alter table public.reward_rules enable row level security;
alter table public.reward_badges enable row level security;
alter table public.reward_events enable row level security;
alter table public.route_sessions enable row level security;
create policy reward_rules_read on public.reward_rules for select to authenticated using(true);
create policy reward_badges_read on public.reward_badges for select to authenticated using(true);
create policy reward_events_read on public.reward_events for select to authenticated using(auth.uid()=user_id);
create policy route_sessions_read on public.route_sessions for select to authenticated using(auth.uid()=user_id);
grant select on public.reward_rules,public.reward_badges,public.reward_events,public.route_sessions to authenticated;
grant all on public.reward_rules,public.reward_badges,public.reward_events,public.route_sessions to service_role;

create function public.award_progress_event(p_user uuid,p_action text,p_source text)
returns integer language plpgsql security definer set search_path='' as $$
declare rule public.reward_rules; awarded integer;
begin
 if p_source is null or length(p_source) not between 1 and 160 then raise exception 'invalid source'; end if;
 -- Serialize awards for an account: prevents concurrent events bypassing the daily cap.
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
 select * into rule from public.reward_rules where action=p_action and enabled;
 if not found then return 0; end if;
 if (select count(*) from public.reward_events where user_id=p_user and action=p_action and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')>=rule.daily_limit then return 0; end if;
 insert into public.reward_events(user_id,action,source_id,points) values(p_user,p_action,p_source,rule.points)
 on conflict(user_id,action,source_id) do nothing returning points into awarded;
 return coalesce(awarded,0);
end $$;
revoke all on function public.award_progress_event(uuid,text,text) from public,anon,authenticated;
-- Moderated reports/contributions can only be awarded by a trusted server using their unique source ID.
grant execute on function public.award_progress_event(uuid,text,text) to service_role;

create function public.get_my_progress() returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); count_routes integer; total_points bigint;
begin
 if uid is null then raise exception 'authentication required'; end if;
 perform public.award_progress_event(uid,'welcome','registration');
 select count(*) into count_routes from public.route_sessions where user_id=uid and completed_at is not null;
 select coalesce(sum(points),0) into total_points from public.reward_events where user_id=uid;
 return jsonb_build_object('points',total_points,'routes',count_routes,
  'reports',(select count(*) from public.reward_events where user_id=uid and action='report_verified'),
  'contributions',(select count(*) from public.reward_events where user_id=uid and action='community_contribution'),
  'badges',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'routesRequired',routes_required,'icon',icon,'unlocked',count_routes>=routes_required) order by routes_required),'[]'::jsonb) from public.reward_badges));
end $$;

create function public.begin_route_session(p_id uuid,p_lat double precision,p_lng double precision,p_distance double precision)
returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'authentication required'; end if;
 if p_id is null then raise exception 'route id required'; end if;
 if exists(select 1 from public.route_sessions where id=p_id and user_id<>uid) then raise exception 'route belongs to another user'; end if;
 insert into public.route_sessions(id,user_id,destination_lat,destination_lng,distance_m) values(p_id,uid,p_lat,p_lng,p_distance)
 on conflict(id) do nothing;
 return p_id;
end $$;

create function public.complete_route_session(p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); session public.route_sessions; fix public.locations; distance_m double precision; before_count integer; awarded integer:=0; new_completion boolean:=false;
begin
 if uid is null then raise exception 'authentication required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
 select * into session from public.route_sessions where id=p_id and user_id=uid for update;
 if not found then raise exception 'route not found'; end if;
 select count(*) into before_count from public.route_sessions where user_id=uid and completed_at is not null;
 if session.completed_at is null then
  if now()<session.started_at+interval '30 seconds' then raise exception 'route too short'; end if;
  select * into fix from public.locations where user_id=uid and created_at>now()-interval '2 minutes' order by created_at desc limit 1;
  if not found or fix.accuracy is null or fix.accuracy>100 then raise exception 'fresh accurate location required'; end if;
  distance_m:=6371000*2*asin(sqrt(least(1.0,power(sin(radians(fix.lat-session.destination_lat)/2),2)+cos(radians(fix.lat))*cos(radians(session.destination_lat))*power(sin(radians(fix.lng-session.destination_lng)/2),2))));
  if distance_m>75 then raise exception 'destination not reached'; end if;
  -- Never turn a second concurrent route into another completion at the same arrival.
  if exists(select 1 from public.route_sessions where user_id=uid and id<>p_id and completed_at>now()-interval '2 minutes') then raise exception 'arrival already recorded'; end if;
  update public.route_sessions set completed_at=now() where id=p_id;
  awarded:=public.award_progress_event(uid,'route_completed',p_id::text);
  new_completion:=true;
 end if;
 return public.get_my_progress() || jsonb_build_object('awarded',awarded,'newCompletion',new_completion,'newBadges',
  (select coalesce(jsonb_agg(id),'[]'::jsonb) from public.reward_badges where new_completion and routes_required>before_count and routes_required<=before_count+1));
end $$;
revoke all on function public.get_my_progress() from public,anon;
revoke all on function public.begin_route_session(uuid,double precision,double precision,double precision) from public,anon;
revoke all on function public.complete_route_session(uuid) from public,anon;
grant execute on function public.get_my_progress(),public.begin_route_session(uuid,double precision,double precision,double precision),public.complete_route_session(uuid) to authenticated;

-- Existing moderation pipelines using service_role unlock points when a report is verified.
create function public.reward_verified_report() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.verified_at is not null and (tg_op='INSERT' or old.verified_at is null) and new.reporter_id is not null and auth.role()='service_role' then
  perform public.award_progress_event(new.reporter_id,'report_verified',new.id::text);
 end if;
 return new;
end $$;
revoke all on function public.reward_verified_report() from public,anon,authenticated;
create trigger reward_verified_report after insert or update of verified_at on public.danger_zones for each row execute function public.reward_verified_report();

create function public.reward_registration() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform public.award_progress_event(new.id,'welcome','registration');
 return new;
end $$;
revoke all on function public.reward_registration() from public,anon,authenticated;
create trigger reward_registration after insert on auth.users for each row execute function public.reward_registration();
