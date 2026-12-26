create function public.cookd_get_cooking_session(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select cookd_private.session_json(entry)
    from cookd_private.cooking_sessions entry
    where entry.account_id = cookd_private.caller() and entry.recipe_id = p_id
  ), 'null'::jsonb);
$$;

revoke all on function public.cookd_get_cooking_session(uuid) from public, anon;
grant execute on function public.cookd_get_cooking_session(uuid) to authenticated;
