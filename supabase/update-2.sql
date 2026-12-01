-- Grizzlys Live: Erweiterung 2
-- Spielerlisten, Topskorer, Spieler des Spiels, Tippspiel, Statistik, Highlights für alle,
-- Sponsoren-Clips und weitere Admins.
-- In Supabase: SQL Editor -> New query -> alles einfügen -> Run (darf mehrfach ausgeführt werden)

-- Hilfsfunktion: Admin per E-Mail hinzufügen (nur Admins dürfen das)
create or replace function public.add_admin(p_email text)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.is_admin() then raise exception 'Nur Admins'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then return 'Diese Person muss sich zuerst auf der Seite registrieren.'; end if;
  insert into public.admins (user_id) values (uid) on conflict do nothing;
  return 'ok';
end $$;
revoke all on function public.add_admin(text) from public, anon;
grant execute on function public.add_admin(text) to authenticated;

create or replace function public.list_admins()
returns table (email text) language sql stable security definer set search_path = public as $$
  select u.email::text from public.admins a join auth.users u on u.id = a.user_id
  where public.is_admin() order by 1;
$$;
revoke all on function public.list_admins() from public, anon;
grant execute on function public.list_admins() to authenticated;

create or replace function public.remove_admin(p_email text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Nur Admins'; end if;
  if (select count(*) from public.admins) <= 1 then return 'Der letzte Admin kann nicht entfernt werden.'; end if;
  delete from public.admins where user_id = (select id from auth.users where lower(email) = lower(trim(p_email)));
  return 'ok';
end $$;
revoke all on function public.remove_admin(text) from public, anon;
grant execute on function public.remove_admin(text) to authenticated;

-- Spielerlisten pro Team
create table if not exists public.players (
  id bigint generated always as identity primary key,
  team text not null check (char_length(team) between 1 and 60),
  nr int check (nr between 0 and 99),
  name text not null check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now()
);
alter table public.players enable row level security;
drop policy if exists "players lesen" on public.players;
drop policy if exists "players admin" on public.players;
create policy "players lesen" on public.players for select to authenticated using (true);
create policy "players admin" on public.players for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.players to authenticated;

-- Gespeicherte Spiele (für Highlights, Topskorer, Tippspiel-Auswertung)
create table if not exists public.games_played (
  key text primary key,
  team text not null default '',
  home text not null,
  away text not null,
  h int not null default 0,
  a int not null default 0,
  events jsonb not null default '[]'::jsonb,
  video text,
  duration int not null default 0,
  test boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.games_played enable row level security;
drop policy if exists "games lesen" on public.games_played;
drop policy if exists "games admin" on public.games_played;
create policy "games lesen" on public.games_played for select to authenticated using (true);
create policy "games admin" on public.games_played for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.games_played to authenticated;

-- Spieler des Spiels (eine Stimme pro Person und Spiel)
create table if not exists public.votes (
  game_key text not null,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  player text not null check (char_length(player) between 1 and 60),
  created_at timestamptz not null default now(),
  primary key (game_key, user_id)
);
alter table public.votes enable row level security;
drop policy if exists "votes lesen" on public.votes;
drop policy if exists "votes neu" on public.votes;
drop policy if exists "votes aendern" on public.votes;
drop policy if exists "votes loeschen" on public.votes;
create policy "votes lesen"    on public.votes for select to authenticated using (true);
create policy "votes neu"      on public.votes for insert to authenticated with check (user_id = auth.uid());
create policy "votes aendern"  on public.votes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "votes loeschen" on public.votes for delete to authenticated using (public.is_admin());
grant select, insert, update, delete on public.votes to authenticated;

-- Tippspiel (ein Tipp pro Person und Spiel, nur vor Spielbeginn)
create table if not exists public.tips (
  game_key text not null,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  h int not null check (h between 0 and 50),
  a int not null check (a between 0 and 50),
  created_at timestamptz not null default now(),
  primary key (game_key, user_id)
);
alter table public.tips enable row level security;
drop policy if exists "tips lesen" on public.tips;
drop policy if exists "tips neu" on public.tips;
drop policy if exists "tips aendern" on public.tips;
drop policy if exists "tips loeschen" on public.tips;
create policy "tips lesen"    on public.tips for select to authenticated using (true);
create policy "tips neu"      on public.tips for insert to authenticated with check (
  user_id = auth.uid() and not exists (select 1 from public.games_played g where g.key = game_key));
create policy "tips aendern"  on public.tips for update to authenticated using (user_id = auth.uid()) with check (
  user_id = auth.uid() and not exists (select 1 from public.games_played g where g.key = game_key));
create policy "tips loeschen" on public.tips for delete to authenticated using (public.is_admin());
grant select, insert, update, delete on public.tips to authenticated;

-- Statistik (nur Admins)
create table if not exists public.stream_stats (
  game_key text primary key,
  title text not null default '',
  peak int not null default 0,
  avg numeric not null default 0,
  minutes int not null default 0,
  samples jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.stream_stats enable row level security;
drop policy if exists "stats admin" on public.stream_stats;
create policy "stats admin" on public.stream_stats for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.stream_stats to authenticated;

-- Sponsoren-Clips (Bilder und kurze Videos, öffentlich lesbar)
insert into storage.buckets (id, name, public, file_size_limit)
values ('sponsoren', 'sponsoren', true, 52428800)
on conflict (id) do update set public = true;
drop policy if exists "sponsoren lesen" on storage.objects;
drop policy if exists "sponsoren hochladen" on storage.objects;
drop policy if exists "sponsoren loeschen" on storage.objects;
create policy "sponsoren lesen"     on storage.objects for select using (bucket_id = 'sponsoren');
create policy "sponsoren hochladen" on storage.objects for insert to authenticated with check (bucket_id = 'sponsoren' and public.is_admin());
create policy "sponsoren loeschen"  on storage.objects for delete to authenticated using (bucket_id = 'sponsoren' and public.is_admin());

-- Echtzeit für neue Tabellen
do $$ begin alter publication supabase_realtime add table public.votes; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.tips; exception when duplicate_object then null; end $$;

select 'Erweiterung 2 fertig' as status;
