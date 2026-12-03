-- Grizzlys Live – Update 8: Neue Konten müssen von einem Admin freigegeben werden
-- Einmal im Supabase SQL Editor ausführen (darf mehrfach ausgeführt werden).

create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'wartet' check (status in ('wartet','ok','gesperrt')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
alter table public.members enable row level security;
drop policy if exists "member eigener" on public.members;
drop policy if exists "member admin" on public.members;
create policy "member eigener" on public.members for select to authenticated using (user_id = auth.uid());
create policy "member admin"   on public.members for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.members to authenticated;

-- Alle bisherigen Konten bleiben freigegeben
insert into public.members (user_id, status, decided_at) select id, 'ok', now() from auth.users on conflict (user_id) do nothing;

-- Neue Konten starten mit «wartet»
create or replace function public.new_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin insert into public.members (user_id) values (new.id) on conflict do nothing; return new; end $$;
drop trigger if exists grizzlys_new_member on auth.users;
create trigger grizzlys_new_member after insert on auth.users for each row execute function public.new_member();

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (select 1 from public.members where user_id = auth.uid() and status = 'ok');
$$;
grant execute on function public.is_member() to authenticated;

create or replace function public.my_status() returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then 'ok' else coalesce((select status from public.members where user_id = auth.uid()), 'wartet') end;
$$;
grant execute on function public.my_status() to authenticated;

create or replace function public.admin_set_status(uid uuid, st text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'nur für Admins'; end if;
  if st not in ('wartet','ok','gesperrt') then raise exception 'ungültig'; end if;
  insert into public.members (user_id, status, decided_at) values (uid, st, now())
    on conflict (user_id) do update set status = excluded.status, decided_at = now();
end $$;
revoke all on function public.admin_set_status(uuid, text) from public, anon;
grant execute on function public.admin_set_status(uuid, text) to authenticated;

-- Nutzerliste für Admins jetzt mit Status
drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table(id uuid, email text, name text, created_at timestamptz, last_sign_in_at timestamptz, status text)
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'nur für Admins'; end if;
  return query
    select u.id, u.email::text, coalesce(u.raw_user_meta_data->>'name', split_part(u.email::text,'@',1))::text,
           u.created_at, u.last_sign_in_at,
           case when exists (select 1 from public.admins a where a.user_id = u.id) then 'admin' else coalesce(m.status, 'wartet') end
    from auth.users u left join public.members m on m.user_id = u.id
    order by (coalesce(m.status,'wartet') = 'wartet') desc, u.created_at desc;
end $$;
revoke all on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

-- Sperre für nicht freigegebene Konten auf allen Tabellen (zusätzlich zu den bestehenden Regeln)
do $$ declare t text; begin
  foreach t in array array['live_state','chat','players','games_played','votes','tips','goal_votes','push_subs'] loop
    execute format('drop policy if exists "nur freigegeben" on public.%I', t);
    execute format('create policy "nur freigegeben" on public.%I as restrictive for all to authenticated using (public.is_member()) with check (public.is_member())', t);
  end loop;
end $$;
drop policy if exists "clips nur freigegeben" on storage.objects;
create policy "clips nur freigegeben" on storage.objects as restrictive for select to authenticated using (bucket_id <> 'clips' or public.is_member());

select 'Fertig: Freigabe durch Admin aktiv' as status;
