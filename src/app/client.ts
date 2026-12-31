import { ConflictError } from "../storage/conflict";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | undefined;
let warnedAboutLocks = false;

function fetchApi(path: string, init?: RequestInit) {
  return fetch("/api/" + path, init).catch(() => {
    throw new ApiError(0, "Impossible de joindre Cookd pour le moment.");
  });
}

function withSessionLock<T>(operation: () => Promise<T>) {
  return navigator.locks
    ? navigator.locks.request("cookd-session", operation)
    : operation();
}

async function sessionError(response: Response) {
  const data = await response.json().catch(() => null);
  return new ApiError(
    response.status,
    data?.error ?? "Impossible de vérifier votre session. Réessayez.",
  );
}

async function refreshSession() {
  const refresh = async () => {
    // Another tab may already have renewed the shared cookies.
    const current = await fetchApi("me");
    if (current.ok) return true;
    if (current.status !== 401) throw await sessionError(current);
    const response = await fetchApi("auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (response.status === 401) return false;
    if (!response.ok) throw await sessionError(response);
    return true;
  };
  refreshing ??= (async () => {
    if (!navigator.locks && !warnedAboutLocks) {
      console.warn(
        "Cookd: cross-tab session locking is unavailable; refresh relies on Supabase token reuse handling.",
      );
      warnedAboutLocks = true;
    }
    return withSessionLock(refresh);
  })().finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

export function apiClient(account?: string, onExpired?: () => void) {
  return async function request<T>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    const headers = new Headers();
    const file = body instanceof Blob ? body : undefined;
    if (body !== undefined)
      headers.set("Content-Type", file ? file.type : "application/json");
    if (account) headers.set("X-Cookd-Account", account);
    const run = () =>
      fetchApi(path, {
        headers,
        method,
        body: file ?? (body === undefined ? undefined : JSON.stringify(body)),
      });
    const changesSession =
      (path === "me" && method === "DELETE") ||
      [
        "auth/sign-out",
        "auth/sign-in",
        "auth/sign-up",
        "auth/confirm-email",
      ].includes(path);
    let result = await (changesSession ? withSessionLock(run) : run());
    if (result.status === 401 && !path.startsWith("auth/")) {
      if (await refreshSession())
        result = await (changesSession ? withSessionLock(run) : run());
      if (result.status === 401) onExpired?.();
    }
    if (result.status === 204) return undefined as T;
    if (result.ok && path === "me/avatar" && method === "GET")
      return (await result.blob()) as T;
    const data = await result.json().catch(() => {
      throw new ApiError(
        result.status,
        "Cookd n’a pas pu joindre le service. Réessayez.",
      );
    });
    if (
      result.status === 409 &&
      (path.startsWith("draft/") ||
        (/^recipes(?:\/|$)/.test(path) && method !== "DELETE"))
    )
      throw new ConflictError(data.error);
    if (!result.ok) throw new ApiError(result.status, data.error);
    return data as T;
  };
}
