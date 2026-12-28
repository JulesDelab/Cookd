create function public.cookd_resolve_pasted_ingredients(p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  proposed jsonb;
  current_row cookd_private.ingredients;
  result jsonb := '[]'::jsonb;
begin
  perform cookd_private.require(jsonb_typeof(p_fields) = 'array');
  perform cookd_private.require(jsonb_array_length(p_fields) between 1 and 500);
  for proposed in select jsonb_array_elements(p_fields) loop
    perform cookd_private.validate_ingredient(proposed);
    select * into current_row from cookd_private.ingredients
      where account_id = owner_id
        and cookd_private.recipe_search_text(name) = cookd_private.recipe_search_text(proposed->>'name')
      order by id limit 1;
    if found then
      result := result || jsonb_build_array(cookd_private.ingredient_json(current_row));
    else
      result := result || jsonb_build_array(public.cookd_write_ingredient(null, null, proposed));
    end if;
  end loop;
  return result;
end;
$$;

revoke all on function public.cookd_resolve_pasted_ingredients(jsonb) from public, anon;
grant execute on function public.cookd_resolve_pasted_ingredients(jsonb) to authenticated;
