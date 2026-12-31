alter table cookd_private.accounts add column deletion_requested_at timestamptz;

create function cookd_private.delete_account_recipes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Drafts, recipes and their cooking sessions reference ingredients. Remove
  -- them before the account foreign keys cascade to the ingredient catalog.
  delete from cookd_private.drafts where account_id = old.id;
  delete from cookd_private.recipes where account_id = old.id;
  return old;
end;
$$;
create trigger cookd_delete_account_recipes before delete on cookd_private.accounts
  for each row execute function cookd_private.delete_account_recipes();
revoke all on function cookd_private.delete_account_recipes() from public, anon, authenticated;

-- Hard deletion revokes refresh tokens. Also reject access tokens issued before
-- deletion on the Data API, where JWT validation alone can still succeed.
create or replace function cookd_private.caller()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  perform cookd_private.require(
    owner_id is not null and (auth.jwt()->'is_anonymous') = 'false'::jsonb
    and exists (select 1 from cookd_private.accounts where id = owner_id),
    'PT401', 'session_required'
  );
  return owner_id;
end;
$$;

create function public.cookd_prepare_account_deletion(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update cookd_private.accounts
    set deletion_requested_at = coalesce(deletion_requested_at, clock_timestamp())
    where id = p_id;
  return found;
end;
$$;

-- Lock against the preparation update so no authenticated avatar write can
-- commit between the storage purge and the Auth deletion.
create function cookd_private.avatar_write_allowed()
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform id from cookd_private.accounts
    where id = auth.uid() and deletion_requested_at is null for share;
  return found;
end;
$$;

drop policy cookd_own_avatar on storage.objects;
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
    and (select cookd_private.avatar_write_allowed())
  );

revoke all on function public.cookd_prepare_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.cookd_prepare_account_deletion(uuid) to service_role;
revoke all on function cookd_private.avatar_write_allowed() from public, anon, authenticated;
grant execute on function cookd_private.avatar_write_allowed() to authenticated;
