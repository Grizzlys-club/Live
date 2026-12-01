-- Grizzlys Live: Erweiterung 4 – Highlight-Clips im Supabase-Speicher (gratis, ohne Karte)
-- In Supabase: SQL Editor -> New query -> alles einfügen -> Run (darf mehrfach ausgeführt werden)
insert into storage.buckets (id, name, public, file_size_limit)
values ('clips', 'clips', true, 52428800)
on conflict (id) do update set public = true;
drop policy if exists "clips lesen" on storage.objects;
drop policy if exists "clips hochladen" on storage.objects;
drop policy if exists "clips loeschen" on storage.objects;
create policy "clips lesen"     on storage.objects for select using (bucket_id = 'clips');
create policy "clips hochladen" on storage.objects for insert to authenticated with check (bucket_id = 'clips' and public.is_admin());
create policy "clips loeschen"  on storage.objects for delete to authenticated using (bucket_id = 'clips' and public.is_admin());
select 'Erweiterung 4 fertig' as status;
