import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { errorMessage } from "../messages";
import type { apiClient } from "./client";
import {
  recipeQueryLimit,
  type RecipeSummary,
  type StoredRecipe,
} from "./schema";

export type RecipePage = { items: RecipeSummary[]; nextCursor: string | null };

const batchSize = 24;
const byTitle = new Intl.Collator("fr-CA", { sensitivity: "base" });

function compareRecipes(a: RecipeSummary, b: RecipeSummary) {
  return byTitle.compare(a.title, b.title) || a.id.localeCompare(b.id);
}

function summarize(recipe: StoredRecipe): RecipeSummary {
  const { ingredients, notes, steps: _steps, ...summary } = recipe;
  return {
    ...summary,
    notesPreview: notes.replaceAll("\r\n", "\n").split("\n\n", 1)[0],
    ingredientCount: ingredients.length,
    ingredientPreview: ingredients.slice(0, 3).map((line) => line.ingredientId),
  };
}

function appendPage(previous: RecipePage | undefined, next: RecipePage) {
  const items = [...(previous?.items ?? [])];
  const seen = new Set(items.map(({ id }) => id));
  for (const item of next.items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return { items, nextCursor: next.nextCursor };
}

type PageState = {
  filters?: string;
  page?: RecipePage;
  boundary?: RecipeSummary;
  failure?: { filters: string; message: string };
};

function useRecipePages(
  request: ReturnType<typeof apiClient>,
  filters: string | undefined,
) {
  const [state, setState] = useState<PageState>({});
  const page = filters === state.filters ? state.page : undefined;
  const error =
    state.failure?.filters === filters ? state.failure?.message : undefined;
  const pending = filters !== undefined && page?.nextCursor !== null && !error;

  useEffect(() => {
    if (filters === undefined) {
      // A new search after returning to the local list starts at the first page.
      if (state.filters !== undefined || state.failure) setState({});
      return;
    }
    if (!pending) return;
    let active = true;
    const params = new URLSearchParams(filters);
    params.set("limit", String(batchSize));
    if (page?.nextCursor) params.set("cursor", page.nextCursor);
    void request<RecipePage>(`recipes?${params}`).then(
      (next) => {
        if (!active) return;
        setState((current) =>
          current === state
            ? {
                filters,
                page: appendPage(page, next),
                boundary: next.items.at(-1) ?? state.boundary,
              }
            : current,
        );
      },
      (error) => {
        if (!active) return;
        setState((current) =>
          current === state
            ? { ...state, failure: { filters, message: errorMessage(error) } }
            : current,
        );
      },
    );
    return () => {
      active = false;
    };
  }, [filters, page, pending, request, state]);

  function update(id: string, replacement?: RecipeSummary) {
    setState((current) => {
      // Changing the state also invalidates any response started before the write.
      if (!current.page) return { ...current };
      const { page, boundary } = current;
      const existing = page.items.find((item) => item.id === id);
      if (existing && replacement && existing.version > replacement.version)
        return current;

      const items = page.items.filter((item) => item.id !== id);
      if (
        replacement &&
        (!page.nextCursor ||
          !boundary ||
          compareRecipes(replacement, boundary) <= 0)
      ) {
        const index = items.findIndex(
          (item) => compareRecipes(replacement, item) < 0,
        );
        items.splice(index === -1 ? items.length : index, 0, replacement);
      }
      return { ...current, page: { ...page, items } };
    });
  }

  return {
    page,
    error,
    pending,
    retry: () => setState((current) => ({ ...current, failure: undefined })),
    refresh: () => setState({}),
    update,
  };
}

export function useCookbook(
  request: ReturnType<typeof apiClient>,
  enabled: boolean,
) {
  const [started, setStarted] = useState(enabled);
  useEffect(() => {
    if (enabled) setStarted(true);
  }, [enabled]);
  const all = useRecipePages(request, started || enabled ? "" : undefined);
  const [query, setQueryText] = useState(
    () =>
      new URLSearchParams(window.location.search)
        .get("q")
        ?.slice(0, recipeQueryLimit) ?? "",
  );
  const [appliedQuery, setAppliedQuery] = useState(query.trim());
  const [favourites, setFavourites] = useState(false);
  const trimmedQuery = query.trim();
  useEffect(() => {
    if (trimmedQuery === appliedQuery) return;
    const timer = window.setTimeout(() => setAppliedQuery(trimmedQuery), 200);
    return () => window.clearTimeout(timer);
  }, [trimmedQuery, appliedQuery]);

  const localFavourites = useMemo(() => {
    if (all.page?.nextCursor !== null) return;
    return {
      items: all.page.items.filter((item) => item.favourite),
      nextCursor: null,
    };
  }, [all.page]);
  const params = new URLSearchParams();
  if (appliedQuery) params.set("q", appliedQuery);
  if (favourites && (appliedQuery || !localFavourites))
    params.set("favourites", "true");
  const filters = params.toString();
  const results = useRecipePages(
    request,
    (started || enabled) && filters ? filters : undefined,
  );
  const currentPage = filters
    ? results.page
    : favourites
      ? localFavourites
      : all.page;
  const [previousPage, setPreviousPage] = useState<RecipePage>();
  useLayoutEffect(() => {
    if (currentPage) setPreviousPage(currentPage);
  }, [currentPage]);

  const active = filters ? results : all;
  return {
    all,
    page: currentPage ?? previousPage,
    pending: active.pending,
    loadingFirstPage: active.pending && !currentPage,
    error: active.error,
    retry: active.retry,
    query,
    setQuery(next: string) {
      setQueryText(next);
      if (!next.trim()) setAppliedQuery("");
    },
    favourites,
    setFavourites(next: boolean) {
      setFavourites(next);
      setAppliedQuery(trimmedQuery);
    },
    update(id: string, recipe?: StoredRecipe) {
      all.update(id, recipe && summarize(recipe));
      if (!recipe || (favourites && !recipe.favourite))
        setPreviousPage(
          (page) =>
            page && {
              ...page,
              items: page.items.filter((item) => item.id !== id),
            },
        );
      results.refresh();
    },
  };
}
