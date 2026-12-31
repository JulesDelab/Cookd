export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const missing = () => new HttpError(404, "Cet élément est introuvable.");

const databaseUnavailable = () =>
  new HttpError(503, "La cuisine est temporairement indisponible. Réessayez.");

export type SupabaseConfig = {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
};

export function projectUrl(config: SupabaseConfig, path: string) {
  if (!config.SUPABASE_URL || !config.SUPABASE_PUBLISHABLE_KEY)
    throw new HttpError(
      503,
      "La connexion Cookd est en cours de configuration.",
    );
  return new URL(path, config.SUPABASE_URL);
}

export class Store {
  constructor(
    private config: SupabaseConfig,
    private accessToken?: string,
  ) {}

  async call<T>(
    operation: string,
    parameters: Record<string, unknown> = {},
  ): Promise<T> {
    const url = projectUrl(this.config, "/rest/v1/rpc/cookd_" + operation);
    const response = await fetch(url.href, {
      method: "POST",
      headers: {
        apikey: this.config.SUPABASE_PUBLISHABLE_KEY!,
        ...(this.accessToken
          ? { Authorization: "Bearer " + this.accessToken }
          : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(parameters),
      redirect: "manual",
    }).catch(() => {
      throw databaseUnavailable();
    });
    if (response.ok) return response.json() as Promise<T>;
    if (response.status === 401)
      throw new HttpError(401, "Votre session a expiré. Reconnectez-vous.");
    const error: { code?: string; message?: string } = await response
      .json()
      .catch(() => ({}));
    if (error.code === "PT404") throw missing();
    if (error.code === "PT409" && error.message === "display_name_taken")
      throw new HttpError(409, displayNameTaken);
    if (error.code === "PT409")
      throw new HttpError(
        409,
        "Une version plus récente existe. Chargez la dernière copie.",
      );
    if (error.code === "PT422" && error.message === "contradictory_conversions")
      throw new HttpError(
        422,
        "Les conversions de cet ingrédient se contredisent.",
      );
    if (error.code === "PT422" && error.message === "ingredient_alias_taken")
      throw new HttpError(422, "Ce nom est déjà reconnu pour un ingrédient.");
    if (error.code === "PT422" && error.message === "ingredient_in_use")
      throw new HttpError(
        422,
        "Cet ingrédient est encore utilisé dans une recette, un brouillon, une session, le garde-manger ou la liste d’épicerie.",
      );
    if (
      error.code === "PT422" &&
      error.message === "grocery_ingredient_unavailable"
    )
      throw new HttpError(
        422,
        "Cet ingrédient n’est plus disponible. Saisissez le nom de l’article ou choisissez une autre suggestion.",
      );
    if (error.code === "PT422" || error.code?.startsWith("22"))
      throw new HttpError(
        422,
        "Vérifiez les champs et les limites du formulaire.",
      );
    if (response.status === 429)
      throw new HttpError(429, "Trop de requêtes. Réessayez dans un instant.");
    throw databaseUnavailable();
  }
}
import { displayNameTaken } from "../app/profile";
