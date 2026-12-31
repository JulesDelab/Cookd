import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { recipeId } from "./schema";

export type KitchenView = "recipes" | "shopping" | "pantry" | "settings";
export type KitchenRoute =
  | { screen: KitchenView | "ingredients" }
  | { screen: "recipe" | "draft"; id: string };
export type KitchenLocation = { search: string; index: number };

function readRoute(): KitchenRoute {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");
  switch (view) {
    case "shopping":
    case "pantry":
    case "settings":
    case "ingredients":
      return { screen: view };
    case "draft":
    case "recipe": {
      const id = recipeId.safeParse(params.get("recipe"));
      if (id.success) return { screen: view, id: id.data };
    }
  }
  return { screen: "recipes" };
}

function routeUrl(route: KitchenRoute) {
  const url = new URL(window.location.href);
  if (route.screen === "recipes") url.searchParams.delete("view");
  else url.searchParams.set("view", route.screen);
  if (route.screen === "recipe" || route.screen === "draft")
    url.searchParams.set("recipe", route.id);
  else url.searchParams.delete("recipe");
  url.hash = "";
  return url;
}

function readIndex(): number | undefined {
  const index = window.history.state?.cookdIndex;
  return Number.isSafeInteger(index) ? index : undefined;
}

export function useKitchenNavigation(
  beforePop: () => boolean | Promise<boolean>,
  afterPop: () => void,
) {
  const [route, setRoute] = useState(readRoute);
  const [leaving, setLeaving] = useState(false);
  const active = useRef({ route, index: readIndex() ?? 0 });
  const transitioning = useRef(false);
  const allowPop = useEffectEvent(beforePop);
  const didPop = useEffectEvent(afterPop);

  useEffect(() => {
    if (readIndex() === undefined) {
      window.history.replaceState(
        { ...window.history.state, cookdIndex: active.current.index },
        "",
      );
    }
    let mounted = true;
    async function pop() {
      if (transitioning.current || readIndex() === active.current.index) return;
      const result = allowPop();
      if (typeof result !== "boolean") {
        transitioning.current = true;
        setLeaving(true);
      }
      const allowed = await result;
      if (!mounted) return;
      transitioning.current = false;
      setLeaving(false);
      // Use the latest destination if the user traversed again during the save.
      const index = readIndex();
      if (index === active.current.index) return;
      if (!allowed) {
        if (index !== undefined)
          window.history.go(active.current.index - index);
        else {
          window.history.pushState(
            { cookdIndex: active.current.index },
            "",
            routeUrl(active.current.route),
          );
        }
        return;
      }
      const next = readRoute();
      const nextIndex = index ?? active.current.index;
      if (index === undefined) {
        window.history.replaceState(
          { ...window.history.state, cookdIndex: nextIndex },
          "",
        );
      }
      active.current = { route: next, index: nextIndex };
      setRoute(next);
      didPop();
    }
    window.addEventListener("popstate", pop);
    return () => {
      mounted = false;
      window.removeEventListener("popstate", pop);
    };
  }, []);

  const navigate = useCallback((next: KitchenRoute, replace = false) => {
    if (transitioning.current && readIndex() !== active.current.index) return;
    const url = routeUrl(next);
    if (url.href === window.location.href) return;
    const index = active.current.index + (replace ? 0 : 1);
    const method = replace ? "replaceState" : "pushState";
    window.history[method]({ cookdIndex: index }, "", url);
    active.current = { route: next, index };
    setRoute(next);
  }, []);

  return {
    route,
    leaving,
    navigate,
    location: (): KitchenLocation => ({
      search: routeUrl(active.current.route).search,
      index: active.current.index,
    }),
    isCurrent: (route: KitchenRoute) =>
      active.current.route === route && readIndex() === active.current.index,
  };
}
