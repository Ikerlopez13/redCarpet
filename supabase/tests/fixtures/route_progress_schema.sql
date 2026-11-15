create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function auth.role() returns text language sql as $$ select current_setting('request.jwt.claim.role',true) $$;
grant usage on schema auth to authenticated,anon,service_role;
create table public.locations(id uuid default gen_random_uuid(),user_id uuid,lat double precision,lng double precision,accuracy double precision,created_at timestamptz default now());
create table public.danger_zones(id uuid default gen_random_uuid(),reporter_id uuid,verified_at timestamptz);
