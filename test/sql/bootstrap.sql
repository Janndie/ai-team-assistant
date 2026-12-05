-- CI ONLY: mirror the role names and bypass behavior used by the hosted database.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema extensions;
grant usage on schema public,extensions to service_role;
create role authenticator nologin noinherit;
-- Simulate permissive platform defaults so the final migration must revoke them.
alter default privileges for role postgres in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon,authenticated,service_role;
alter default privileges for role postgres in schema public grant execute on functions to public,anon,authenticated,service_role;
create table public.unrelated_ci_fixture(id int);
revoke all on public.unrelated_ci_fixture from public,anon,authenticated;
