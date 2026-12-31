export const authLinks = {
  "sign-in": "#connexion",
  "sign-up": "#inscription",
  forgot: "#mot-de-passe-oublie",
} as const;

export type AuthPage = keyof typeof authLinks;

export function readAuthPage(): AuthPage | undefined {
  return (Object.keys(authLinks) as AuthPage[]).find(
    (page) => authLinks[page] === window.location.hash,
  );
}
