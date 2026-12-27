create collation cookd_private.display_name_ci (
  provider = icu, locale = 'und-u-ks-level2', deterministic = false
);

create function cookd_private.trim_display_name(value text)
returns text language sql immutable strict set search_path = '' as $$
  select btrim(value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
$$;

alter table cookd_private.accounts add column display_name text;

-- Preserve existing kitchens and give legacy members a unique name to edit.
update cookd_private.accounts set display_name = 'Compte ' || id;
insert into cookd_private.accounts (id, display_name)
  select id, 'Compte ' || id from auth.users where not is_anonymous
  on conflict (id) do nothing;

alter table cookd_private.accounts alter column display_name set not null;
alter table cookd_private.accounts add constraint valid_display_name check (
  char_length(display_name) between 1 and 60
  and display_name = cookd_private.trim_display_name(display_name)
);
create unique index accounts_display_name_ci
  on cookd_private.accounts (display_name collate cookd_private.display_name_ci);

create function cookd_private.register_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.is_anonymous then
    insert into cookd_private.accounts (id, display_name)
    values (new.id, cookd_private.trim_display_name(new.raw_user_meta_data->>'display_name'));
  end if;
  return new;
end;
$$;
create trigger cookd_register_profile after insert on auth.users
  for each row execute function cookd_private.register_profile();

create or replace function public.cookd_account()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
begin
  insert into cookd_private.preferences(account_id) values (owner_id) on conflict do nothing;
  insert into cookd_private.drafts(account_id) values (owner_id) on conflict do nothing;
  return owner_id;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cookd-avatars', 'cookd-avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp']);

create policy cookd_own_avatar on storage.objects for all to authenticated
  using (
    bucket_id = 'cookd-avatars'
    and (select auth.jwt()->'is_anonymous') = 'false'::jsonb
    and name = (select auth.uid()::text) || '/avatar'
  )
  with check (
    bucket_id = 'cookd-avatars'
    and (select auth.jwt()->'is_anonymous') = 'false'::jsonb
    and name = (select auth.uid()::text) || '/avatar'
  );

create function public.cookd_display_name_available(p_display_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from cookd_private.accounts
    where display_name = cookd_private.trim_display_name(p_display_name)
      collate cookd_private.display_name_ci
  );
$$;

create function public.cookd_profile()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := public.cookd_account();
begin
  return (
    select jsonb_build_object('displayName', account.display_name, 'avatarVersion', avatar.updated_at)
    from cookd_private.accounts account
    left join storage.objects avatar
      on avatar.bucket_id = 'cookd-avatars' and avatar.name = caller_id::text || '/avatar'
    where account.id = caller_id
  );
end;
$$;

create function public.cookd_rename_profile(p_display_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
begin
  p_display_name := cookd_private.trim_display_name(p_display_name);
  perform cookd_private.require(char_length(p_display_name) between 1 and 60, 'PT422', 'invalid_display_name');
  update cookd_private.accounts set display_name = p_display_name where id = owner_id;
  return public.cookd_profile();
exception when unique_violation then
  raise exception using errcode = 'PT409', message = 'display_name_taken';
end;
$$;

revoke execute on function cookd_private.trim_display_name(text), cookd_private.register_profile()
  from public, anon, authenticated;
revoke all on function public.cookd_display_name_available(text), public.cookd_profile(),
  public.cookd_rename_profile(text) from public, anon, authenticated;
grant execute on function public.cookd_display_name_available(text) to anon, authenticated;
grant execute on function public.cookd_profile(), public.cookd_rename_profile(text) to authenticated;
