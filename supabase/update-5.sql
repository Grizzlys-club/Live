-- Grizzlys Live – Update 5: Nutzerliste für Admins, Chat-Löschen für alle sichtbar
-- Einmal im Supabase SQL Editor ausführen (New query → alles einfügen → Run).

-- Admins sehen alle registrierten Nutzer (Name, E-Mail, registriert, letzte Anmeldung)
create or replace function public.admin_list_users()
returns table(id uuid, email text, name text, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'nur für Admins'; end if;
  return query
    select u.id, u.email::text, coalesce(u.raw_user_meta_data->>'name', split_part(u.email::text,'@',1))::text,
           u.created_at, u.last_sign_in_at
    from auth.users u order by u.created_at desc;
end $$;
revoke all on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

-- Gelöschte Chat-Nachrichten verschwinden sofort bei allen Zuschauern
alter table public.chat replica identity full;

select 'Fertig: Nutzerliste und Chat-Löschen' as status;
