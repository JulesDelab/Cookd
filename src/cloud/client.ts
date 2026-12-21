import { ConflictError } from "../storage/repository";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | undefined;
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
    const current = await fetch("/api/me");
    if (current.ok) return true;
    if (current.status !== 401) throw await sessionError(current);
    const response = await fetch("/api/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (response.status === 401) return false;
    if (!response.ok) throw await sessionError(response);
    return true;
  };
  refreshing ??= (async () =>
    navigator.locks
      ? await navigator.locks.request("cookd-session", refresh)
      : await refresh())().finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

export function cloudClient(account?: string, onExpired?: () => void) {
  return async function request<T>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    const headers = new Headers();
    if (body !== undefined) headers.set("Content-Type", "application/json");
    if (account) headers.set("X-Cookd-Account", account);
    const run = () =>
      fetch("/api/" + path, {
        headers,
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    let result = await run();
    if (result.status === 401 && !path.startsWith("auth/")) {
      if (await refreshSession()) result = await run();
      if (result.status === 401) onExpired?.();
    }
    if (result.status === 204) return undefined as T;
    const data = await result.json().catch(() => {
      throw new ApiError(
        result.status,
        "Cookd n’a pas pu joindre le service. Réessayez.",
      );
    });
    if (
      result.status === 409 &&
      (path === "draft" ||
        (/^recipes(?:\/|$)/.test(path) && method !== "DELETE"))
    )
      throw new ConflictError(data.error);
    if (!result.ok) throw new ApiError(result.status, data.error);
    return data as T;
  };
}
