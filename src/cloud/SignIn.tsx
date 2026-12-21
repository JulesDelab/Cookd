import { useState, type FormEvent } from "react";
import type { Account } from "./schema";
import { ApiError, cloudClient } from "./client";
import { errorMessage } from "../messages";
import { ErrorText } from "../ui/common";

const request = cloudClient();

export function SignIn({
  onSignIn,
  account,
}: {
  onSignIn: (account: Account) => void;
  account?: Account;
}) {
  const [email, setEmail] = useState(account?.email ?? "");
  const [token, setToken] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    await request("auth/send-code", "POST", { email: email.trim() });
    setToken("");
    setSent(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!sent) await send();
      else {
        await request("auth/verify-code", "POST", {
          email: email.trim(),
          token,
        });
        const verified = await request<Account>("me");
        if (account && verified.id !== account.id)
          throw new ApiError(
            401,
            "Reconnectez-vous au compte de ce brouillon.",
          );
        onSignIn(verified);
      }
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="paper form-stack cloud-sign-in"
      onSubmit={(event) => void submit(event)}
    >
      <h1>
        {account ? "Reconnectez-vous à Cookd" : "Votre livre de recettes privé"}
      </h1>
      {!account && !sent && (
        <p>Recevez un code à six chiffres par courriel pour vous connecter.</p>
      )}
      {sent ? (
        <label>
          Code envoyé à {email}
          <input
            key="code"
            autoFocus
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            value={token}
            disabled={busy}
            onChange={(event) => setToken(event.target.value)}
          />
        </label>
      ) : (
        <label>
          Adresse courriel
          <input
            autoFocus
            type="email"
            autoComplete="email"
            value={email}
            required
            maxLength={254}
            disabled={busy || !!account}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
      )}
      <ErrorText>{error}</ErrorText>
      <div className="actions">
        <button className="primary" disabled={busy}>
          {sent ? "Se connecter" : "Envoyer un code"}
        </button>
        {sent && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => {
              setSent(false);
              setError("");
            }}
          >
            {account
              ? "Demander un nouveau code"
              : "Modifier l’adresse ou renvoyer un code"}
          </button>
        )}
      </div>
    </form>
  );
}
