import {
  avatarSizeError,
  avatarSizeLimit,
  avatarTypeError,
  avatarTypes,
  displayNameError,
  displayNameLimit,
  type AvatarType,
} from "../app/profile";
import type { Account, AccountProfile } from "../app/schema";
import {
  HttpError,
  missing,
  projectUrl,
  type Store,
  type SupabaseConfig,
} from "./database";

type Identity = Pick<Account, "id" | "email">;

export function readDisplayName(value: string) {
  const name = value.trim();
  if (!name || [...name].length > displayNameLimit || name.includes("\0"))
    throw new HttpError(422, displayNameError);
  return name;
}

export async function getProfile(
  store: Store,
  account: Identity,
): Promise<Account> {
  return { ...account, ...(await store.call<AccountProfile>("profile")) };
}

export async function renameProfile(
  store: Store,
  account: Identity,
  displayName: string,
): Promise<Account> {
  const profile = await store.call<AccountProfile>("rename_profile", {
    p_display_name: readDisplayName(displayName),
  });
  return { ...account, ...profile };
}

function detectAvatarType(bytes: Uint8Array): AvatarType | undefined {
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte))
    return "image/png";
  if ([255, 216, 255].every((byte, i) => bytes[i] === byte))
    return "image/jpeg";
  const decoder = new TextDecoder();
  if (
    decoder.decode(bytes.subarray(0, 4)) === "RIFF" &&
    /^WEBPVP8[ LX]/.test(decoder.decode(bytes.subarray(8, 16)))
  )
    return "image/webp";
}

async function readAvatar(request: Request) {
  const type = avatarTypes.find(
    (value) => value === request.headers.get("Content-Type"),
  );
  if (!type) throw new HttpError(415, avatarTypeError);
  if (Number(request.headers.get("Content-Length")) > avatarSizeLimit)
    throw new HttpError(413, avatarSizeError);
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(415, avatarTypeError);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > avatarSizeLimit) {
      await reader.cancel();
      throw new HttpError(413, avatarSizeError);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (detectAvatarType(bytes) !== type)
    throw new HttpError(415, avatarTypeError);
  return { bytes, type };
}

export const avatarBucket = "cookd-avatars";
export const avatarKey = (accountId: string) => accountId + "/avatar";
const storageError = () =>
  new HttpError(
    503,
    "La photo de profil est temporairement indisponible. Réessayez.",
  );

export async function avatarRequest(
  request: Request,
  env: SupabaseConfig,
  account: Identity,
  access: string,
) {
  const method = request.method;
  const bucket = avatarBucket;
  const key = avatarKey(account.id);
  const headers = new Headers({
    apikey: env.SUPABASE_PUBLISHABLE_KEY ?? "",
    Authorization: "Bearer " + access,
  });
  let path = "/authenticated/" + bucket + "/" + key;
  let body: BodyInit | undefined;
  if (method === "PUT") {
    const { bytes, type } = await readAvatar(request);
    headers.set("Content-Type", type);
    headers.set("x-upsert", "true");
    path = "/" + bucket + "/" + key;
    body = bytes;
  } else if (method === "DELETE") {
    headers.set("Content-Type", "application/json");
    path = "/" + bucket;
    body = JSON.stringify({ prefixes: [key] });
  }
  const url = projectUrl(env, "/storage/v1/object" + path);
  const response = await fetch(url, {
    method: method === "PUT" ? "POST" : method,
    headers,
    body,
    redirect: "manual",
  }).catch(() => {
    throw storageError();
  });
  if (!response.ok) {
    if (response.status === 401)
      throw new HttpError(401, "Votre session a expiré. Reconnectez-vous.");
    if (response.status === 404) throw missing();
    if (method === "GET" && response.status === 400) {
      const error: { code?: string; statusCode?: string } = await response
        .json()
        .catch(() => ({}));
      if (error.code === "NoSuchKey" || error.statusCode === "404")
        throw missing();
    }
    if (response.status === 413) throw new HttpError(413, avatarSizeError);
    throw storageError();
  }
  if (method !== "GET") return response;
  const type = avatarTypes.find(
    (value) => value === response.headers.get("Content-Type")?.split(";")[0],
  );
  if (!type) throw missing();
  return new Response(response.body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
