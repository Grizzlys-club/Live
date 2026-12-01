-- Grizzlys Live: Datenbank einrichten
-- In Supabase: SQL Editor -> New query -> alles einfügen -> Run

-- 1) Admins (nur per Benutzer-ID, damit sich niemand mit fremder E-Mail Admin-Rechte holt)
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.admins enable row level security;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- 2) Live-Spielstand (lesen: alle Angemeldeten, schreiben: nur Admins)
create table if not exists public.live_state (
  id text primary key,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.live_state enable row level security;
drop policy if exists "live lesen" on public.live_state;
drop policy if exists "live neu" on public.live_state;
drop policy if exists "live aendern" on public.live_state;
create policy "live lesen"   on public.live_state for select to authenticated using (true);
create policy "live neu"     on public.live_state for insert to authenticated with check (public.is_admin());
create policy "live aendern" on public.live_state for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- 3) Chat (lesen und schreiben: Angemeldete, löschen: Admins)
create table if not exists public.chat (
  id bigint generated always as identity primary key,
  game_id text not null default '',
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  msg text not null check (char_length(msg) between 1 and 200),
  created_at timestamptz not null default now()
);
alter table public.chat enable row level security;
drop policy if exists "chat lesen" on public.chat;
drop policy if exists "chat schreiben" on public.chat;
drop policy if exists "chat loeschen" on public.chat;
create policy "chat lesen"     on public.chat for select to authenticated using (true);
create policy "chat schreiben" on public.chat for insert to authenticated with check (user_id = auth.uid());
create policy "chat loeschen"  on public.chat for delete to authenticated using (public.is_admin());

grant select, insert, update on public.live_state to authenticated;
grant select, insert, delete on public.chat to authenticated;

-- 4) Echtzeit einschalten
do $$ begin
  alter publication supabase_realtime add table public.live_state;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.chat;
exception when duplicate_object then null; end $$;

-- 5) Dich zum Admin machen
--    WICHTIG: Zuerst auf der Webseite mit barutti52@outlook.com registrieren, dann dieses Skript ausführen.
--    (Wenn du dich erst später registrierst: diese Zeile einfach nochmals ausführen.)
insert into public.admins (user_id)
select id from auth.users where lower(email) = 'barutti52@outlook.com'
on conflict do nothing;

select 'Fertig. Admins: ' || count(*) as status from public.admins;
