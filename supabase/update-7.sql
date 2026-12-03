-- Grizzlys Live – Update 7: Sicherheit
-- Einmal im Supabase SQL Editor ausführen (darf mehrfach ausgeführt werden).

-- 1) Highlight-Clips (Kinder!) nur noch für angemeldete Nutzer: Speicher nicht mehr öffentlich
update storage.buckets set public = false where id = 'clips';
drop policy if exists "clips lesen" on storage.objects;
create policy "clips lesen" on storage.objects for select to authenticated using (bucket_id = 'clips');

-- 2) Chat-Bremse auf dem Server: höchstens 1 Nachricht alle 2 Sekunden und 12 pro Minute pro Person
create or replace function public.chat_bremse() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.chat where user_id = new.user_id and created_at > now() - interval '2 seconds') then
    raise exception 'Bitte etwas langsamer schreiben.';
  end if;
  if (select count(*) from public.chat where user_id = new.user_id and created_at > now() - interval '1 minute') >= 12 then
    raise exception 'Zu viele Nachrichten – bitte kurz warten.';
  end if;
  return new;
end $$;
drop trigger if exists chat_bremse on public.chat;
create trigger chat_bremse before insert on public.chat for each row execute function public.chat_bremse();

select 'Fertig: Clips geschützt, Chat-Bremse aktiv' as status;
