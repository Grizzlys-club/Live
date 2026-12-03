-- Grizzlys Live – Update 11: fertige Filme vom GitHub-Server
alter table public.games_played add column if not exists ended_at timestamptz;
alter table public.games_played add column if not exists films jsonb;
select 'Fertig: Filme' as status;
