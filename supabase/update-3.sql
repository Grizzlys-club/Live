-- Grizzlys Live: Erweiterung 3 – Push-Benachrichtigungen
-- In Supabase: SQL Editor -> New query -> alles einfügen -> Run (darf mehrfach ausgeführt werden)
create table if not exists public.push_subs (
  endpoint text primary key check (endpoint like 'https://%'),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "push eigene" on public.push_subs;
drop policy if exists "push admin lesen" on public.push_subs;
drop policy if exists "push admin loeschen" on public.push_subs;
create policy "push eigene"        on public.push_subs for all    to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "push admin lesen"   on public.push_subs for select to authenticated using (public.is_admin());
create policy "push admin loeschen" on public.push_subs for delete to authenticated using (public.is_admin());
grant select, insert, update, delete on public.push_subs to authenticated;
select 'Erweiterung 3 fertig' as status;
