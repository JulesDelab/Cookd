create or replace function cookd_private.caller()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  perform cookd_private.require(
    owner_id is not null and (auth.jwt()->'is_anonymous') = 'false'::jsonb,
    'PT401', 'session_required'
  );
  return owner_id;
end;
$$;
