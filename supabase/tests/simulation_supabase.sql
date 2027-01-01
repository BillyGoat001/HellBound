-- Imite le minimum de Supabase pour tester schema.sql sur un PostgreSQL local.
-- Ne jamais exécuter sur le vrai projet.
create role anon nologin;
create role authenticated nologin;
create schema auth;
grant usage on schema auth, public to anon, authenticated;
create table auth.identities (provider_id text, provider text, user_id uuid, unique (provider_id, provider));
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
-- Canal temps réel : les messages envoyés par la base sont rangés dans realtime.messages.
create schema realtime;
grant usage on schema realtime to anon, authenticated;
create table realtime.messages (id bigint generated always as identity, topic text, extension text default 'broadcast', event text, payload jsonb, private boolean);
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to anon, authenticated;
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as $$
  insert into realtime.messages (topic, event, payload, private) values ($3, $2, $1, $4) $$;
-- Pire cas : les anciens projets donnent tous les droits par défaut.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
