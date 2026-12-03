-- Grizzlys Live – Update 10: Anmeldungen direkt auf der Seite (Probetraining, Schneetag, Camp, Helfen)
-- Einmal im Supabase SQL Editor ausführen (darf mehrfach ausgeführt werden).

create table if not exists public.anmeldungen (
  id bigint generated always as identity primary key,
  art text not null check (art in ('probe','schneetag','camp','helfer')),
  daten jsonb not null default '{}'::jsonb check (pg_column_size(daten) < 8000),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  erledigt boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.anmeldungen enable row level security;
drop policy if exists "anmeldung neu" on public.anmeldungen;
drop policy if exists "anmeldung eigene" on public.anmeldungen;
drop policy if exists "anmeldung admin" on public.anmeldungen;
create policy "anmeldung neu"    on public.anmeldungen for insert to authenticated with check (user_id = auth.uid());
create policy "anmeldung eigene" on public.anmeldungen for select to authenticated using (user_id = auth.uid());
create policy "anmeldung admin"  on public.anmeldungen for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.anmeldungen to authenticated;

-- Höchstens 10 Anmeldungen pro Person und Tag (gegen Spam)
create or replace function public.anmeldung_bremse() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.anmeldungen where user_id = new.user_id and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Zu viele Anmeldungen heute – bitte melde dich per E-Mail.';
  end if;
  return new;
end $$;
drop trigger if exists anmeldung_bremse on public.anmeldungen;
create trigger anmeldung_bremse before insert on public.anmeldungen for each row execute function public.anmeldung_bremse();

-- Rückennummern bis 100 erlauben
alter table public.players drop constraint if exists players_nr_check;
alter table public.players add constraint players_nr_check check (nr between 0 and 100);

select 'Fertig: Anmeldungen und Nummern bis 100' as status;
