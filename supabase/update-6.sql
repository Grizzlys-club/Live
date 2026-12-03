-- Grizzlys Live – Update 6: Benachrichtigungen pro Team, Tor des Monats
-- Einmal im Supabase SQL Editor ausführen (darf mehrfach ausgeführt werden).

-- Push nur für gewählte Teams (leer = alle)
alter table public.push_subs add column if not exists teams text[];

-- Tor des Monats: jede Person hat pro Monat eine Stimme
create table if not exists public.goal_votes (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  game_key text not null check (char_length(game_key) between 1 and 120),
  ev_t int not null,
  created_at timestamptz not null default now(),
  primary key (user_id, month)
);
alter table public.goal_votes enable row level security;
drop policy if exists "tdm lesen" on public.goal_votes;
drop policy if exists "tdm eigene" on public.goal_votes;
drop policy if exists "tdm admin" on public.goal_votes;
create policy "tdm lesen"  on public.goal_votes for select to authenticated using (true);
create policy "tdm eigene" on public.goal_votes for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "tdm admin"  on public.goal_votes for delete to authenticated using (public.is_admin());
grant select, insert, update, delete on public.goal_votes to authenticated;
do $$ begin
  alter publication supabase_realtime add table public.goal_votes;
exception when duplicate_object then null; end $$;

select 'Fertig: Team-Benachrichtigungen und Tor des Monats' as status;
