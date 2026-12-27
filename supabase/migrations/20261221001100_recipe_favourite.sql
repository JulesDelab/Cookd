create function public.cookd_set_recipe_favourite(p_id uuid, p_version bigint, p_favourite boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  draft_state jsonb;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 1) and p_favourite is not null);
  perform cookd_private.require(
    cookd_private.recipe_version(owner_id, p_id) = p_version, 'PT409', 'stale_version'
  );
  update cookd_private.recipes
    set favourite = p_favourite, version = version + 1
    where account_id = owner_id and id = p_id and favourite <> p_favourite;
  if found then
    -- Rebase a current draft for this recipe without replacing any other edits.
    update cookd_private.drafts
      set form = jsonb_set(form, '{favourite}', to_jsonb(p_favourite)),
          base_version = p_version + 1, revision = revision + 1
      where account_id = owner_id and recipe_id = p_id and base_version = p_version;
    if found then
      draft_state := public.cookd_get_draft();
    end if;
  end if;
  return jsonb_build_object('recipe', public.cookd_get_recipe(p_id), 'draftState', draft_state);
end;
$$;

revoke all on function public.cookd_set_recipe_favourite(uuid, bigint, boolean) from public, anon, authenticated;
grant execute on function public.cookd_set_recipe_favourite(uuid, bigint, boolean) to authenticated;
