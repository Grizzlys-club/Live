-- Grizzlys Live – Update 9: Zwei-Faktor für Admins, Chat melden, Live-Umfragen, Push bei neuer Anmeldung
-- Einmal im Supabase SQL Editor ausführen (darf mehrfach ausgeführt werden).

-- 1) Admin-Rechte nur mit zweitem Faktor, sobald der Admin einen eingerichtet hat
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
     and (coalesce(auth.jwt()->>'aal','aal1') = 'aal2'
          or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'));
$$;
create or replace function public.admin_needs_mfa()
returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
     and exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
     and coalesce(auth.jwt()->>'aal','aal1') <> 'aal2';
$$;
grant execute on function public.admin_needs_mfa() to authenticated;

-- 2) Chat-Nachrichten melden
create table if not exists public.reports (
  id bigint generated always as identity primary key,
  chat_id bigint not null,
  msg text not null default '' check (char_length(msg) <= 220),
  name text not null default '' check (char_length(name) <= 60),
  reporter uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (chat_id, reporter)
);
alter table public.reports enable row level security;
drop policy if exists "melden" on public.reports;
drop policy if exists "meldungen admin" on public.reports;
create policy "melden" on public.reports for insert to authenticated with check (reporter = auth.uid() and public.is_member());
create policy "meldungen admin" on public.reports for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, delete on public.reports to authenticated;

-- 3) Live-Umfragen
create table if not exists public.poll_votes (
  poll_id text not null check (char_length(poll_id) between 1 and 60),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  opt int not null check (opt between 0 and 5),
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);
alter table public.poll_votes enable row level security;
drop policy if exists "umfrage lesen" on public.poll_votes;
drop policy if exists "umfrage eigene" on public.poll_votes;
create policy "umfrage lesen"  on public.poll_votes for select to authenticated using (public.is_member());
create policy "umfrage eigene" on public.poll_votes for all to authenticated using (user_id = auth.uid() and public.is_member()) with check (user_id = auth.uid() and public.is_member());
grant select, insert, update, delete on public.poll_votes to authenticated;
do $$ begin alter publication supabase_realtime add table public.poll_votes; exception when duplicate_object then null; end $$;

-- 4) Push an die Admins, wenn sich jemand neu anmeldet (einmal pro neuem Konto)
alter table public.members add column if not exists notified boolean not null default false;
create or replace function public.pending_notify_targets()
returns table(endpoint text, p256dh text, auth text, name text)
language plpgsql security definer set search_path = public, auth as $$
declare nm text;
begin
  update public.members set notified = true
   where user_id = auth.uid() and status = 'wartet' and not notified;
  if not found then return; end if;
  select coalesce(raw_user_meta_data->>'name', split_part(email::text,'@',1)) into nm from auth.users where id = auth.uid();
  return query select s.endpoint, s.p256dh, s.auth, nm from public.push_subs s join public.admins a on a.user_id = s.user_id;
end $$;
revoke all on function public.pending_notify_targets() from public, anon;
grant execute on function public.pending_notify_targets() to authenticated;

select 'Fertig: Zwei-Faktor, Melden, Umfragen, Anmelde-Push' as status;
