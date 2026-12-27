import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Account } from "./schema";
import { apiClient } from "./client";
import { errorMessage } from "../messages";
import { ErrorText } from "../ui/common";
import {
  displayNameError,
  displayNameLimit,
  maximumPasswordBytes,
  minimumPasswordLength,
  passwordLengthError,
} from "./profile";

type EmailLink = { mode: "confirm" | "reset"; tokenHash: string };
type Mode = "sign-in" | "sign-up" | "forgot" | EmailLink["mode"];

export function readEmailLink(): EmailLink | undefined {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const confirmation = params.get("confirmation");
  const recovery = params.get("recuperation");
  if (confirmation) return { mode: "confirm", tokenHash: confirmation };
  if (recovery) return { mode: "reset", tokenHash: recovery };
}

const titles: Record<Mode, string> = {
  "sign-in": "Se connecter",
  "sign-up": "Créer un compte",
  forgot: "Mot de passe oublié",
  confirm: "Confirmer mon adresse courriel",
  reset: "Choisir un nouveau mot de passe",
};

export function SignIn({
  onSignIn,
  account,
  emailLink,
}: {
  onSignIn: (account: Account) => void;
  account?: Account;
  emailLink?: EmailLink;
}) {
  const [mode, setMode] = useState<Mode>(emailLink?.mode ?? "sign-in");
  const [email, setEmail] = useState(account?.email ?? "");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);
  const newPassword = mode === "sign-up" || mode === "reset";
  const title =
    mode === "sign-in" && account ? "Reconnectez-vous à Cookd" : titles[mode];

  useEffect(() => {
    if (focusHeading.current) {
      heading.current?.focus();
      focusHeading.current = false;
    }
  }, [mode]);

  function switchMode(next: Mode, message = "") {
    focusHeading.current = true;
    setMode(next);
    setPassword("");
    setConfirmation("");
    setError("");
    setNotice(message);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    const request = apiClient(account?.id);
    const address = email.trim();
    try {
      if (
        newPassword &&
        new TextEncoder().encode(password).byteLength > maximumPasswordBytes
      )
        throw new Error(passwordLengthError);
      if (mode === "sign-up") {
        if (!displayName.trim()) throw new Error(displayNameError);
        const signedIn = await request<Account | undefined>(
          "auth/sign-up",
          "POST",
          {
            email: address,
            password,
            displayName: displayName.trim(),
          },
        );
        if (signedIn) onSignIn(signedIn);
        else
          switchMode(
            "sign-in",
            "Consultez votre boîte de réception pour confirmer votre adresse courriel.",
          );
      } else if (mode === "forgot") {
        await request("auth/request-password-reset", "POST", {
          email: address,
        });
        setNotice(
          "Si un compte est associé à cette adresse, vous recevrez un lien de réinitialisation.",
        );
      } else if (mode === "reset") {
        if (password !== confirmation)
          throw new Error("Les mots de passe ne correspondent pas.");
        await request("auth/reset-password", "POST", {
          tokenHash: emailLink?.tokenHash,
          password,
        });
        switchMode(
          "sign-in",
          "Votre mot de passe a été modifié. Vous pouvez maintenant vous connecter.",
        );
      } else if (mode === "confirm") {
        onSignIn(
          await request<Account>("auth/confirm-email", "POST", {
            tokenHash: emailLink?.tokenHash,
          }),
        );
      } else {
        onSignIn(
          await request<Account>("auth/sign-in", "POST", {
            email: address,
            password,
          }),
        );
      }
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      id={account ? undefined : "connexion"}
      className="paper form-stack sign-in-form"
      onSubmit={(event) => void submit(event)}
    >
      <h2 ref={heading} tabIndex={-1}>
        {title}
      </h2>
      {mode === "sign-up" && (
        <label>
          Nom d’affichage
          <input
            name="displayName"
            autoComplete="nickname"
            value={displayName}
            required
            maxLength={displayNameLimit}
            readOnly={busy}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </label>
      )}
      {mode !== "confirm" && mode !== "reset" && (
        <label>
          Adresse courriel
          <input
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            required
            maxLength={254}
            readOnly={busy || !!account}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
      )}
      {(mode === "sign-in" || newPassword) && (
        <label>
          {mode === "reset" ? "Nouveau mot de passe" : "Mot de passe"}
          <input
            name="password"
            type="password"
            data-autofocus={account ? "" : undefined}
            autoComplete={newPassword ? "new-password" : "current-password"}
            required
            minLength={newPassword ? minimumPasswordLength : undefined}
            maxLength={maximumPasswordBytes}
            value={password}
            readOnly={busy}
            onChange={(event) => setPassword(event.target.value)}
          />
          {newPassword && (
            <span className="field-hint">Au moins 8 caractères.</span>
          )}
        </label>
      )}
      {mode === "reset" && (
        <label>
          Confirmer le nouveau mot de passe
          <input
            name="passwordConfirmation"
            type="password"
            autoComplete="new-password"
            required
            value={confirmation}
            readOnly={busy}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </label>
      )}
      {notice && <p role="status">{notice}</p>}
      <ErrorText>{error}</ErrorText>
      <div className="actions">
        <button className="primary" disabled={busy}>
          {mode === "forgot" ? "Envoyer le lien" : title}
        </button>
        {mode !== "sign-in" && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => switchMode("sign-in")}
          >
            Retour à la connexion
          </button>
        )}
        {mode === "sign-in" && !account && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => switchMode("sign-up")}
          >
            Créer un compte
          </button>
        )}
        {(mode === "sign-in" || mode === "reset") && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => switchMode("forgot")}
          >
            {mode === "reset"
              ? "Demander un autre lien"
              : "Mot de passe oublié?"}
          </button>
        )}
      </div>
    </form>
  );
}
