import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type Ref,
} from "react";
import type { Account } from "./schema";
import { apiClient } from "./client";
import { errorMessage } from "../messages";
import { ErrorText } from "../ui/common";
import { authLinks, type AuthPage } from "./publicNavigation";
import {
  displayNameError,
  displayNameLimit,
  maximumPasswordBytes,
  minimumPasswordLength,
  passwordLengthError,
} from "./profile";

type EmailLink = { mode: "confirm" | "reset"; tokenHash: string };
type Mode = AuthPage | EmailLink["mode"];

export function readEmailLink(): EmailLink | undefined {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const confirmation = params.get("confirmation");
  const recovery = params.get("recuperation");
  if (confirmation) return { mode: "confirm", tokenHash: confirmation };
  if (recovery) return { mode: "reset", tokenHash: recovery };
}

export const authTitles: Record<Mode, string> = {
  "sign-in": "Connexion",
  "sign-up": "Créer un compte",
  forgot: "Mot de passe oublié",
  confirm: "Confirmer mon adresse courriel",
  reset: "Nouveau mot de passe",
};

function PasswordField({
  label,
  hint,
  ...input
}: Omit<ComponentProps<"input">, "id" | "type"> & {
  label: string;
  hint?: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const target =
    input.name === "passwordConfirmation"
      ? "la confirmation du mot de passe"
      : "le mot de passe";

  return (
    <div className="password-field">
      <label htmlFor={id}>{label}</label>
      <div className="password-entry">
        <input
          {...input}
          id={id}
          type={visible ? "text" : "password"}
          aria-describedby={hint ? `${id}-hint` : undefined}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
        />
        <button
          type="button"
          className="password-toggle"
          aria-label={`${visible ? "Masquer" : "Afficher"} ${target}`}
          aria-controls={id}
          onClick={() => setVisible(!visible)}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
            {visible && <path d="m3 21 18-18" />}
          </svg>
        </button>
      </div>
      {hint && (
        <span className="field-hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}

type SignInProps = {
  onSignIn: (account: Account) => void;
  account?: Account;
  initialEmail?: string;
  emailLink?: EmailLink;
  page?: AuthPage;
  signInNotice?: string;
  onShowSignIn?: (notice: string) => void;
};

export function SignIn(props: SignInProps) {
  const [email, setEmail] = useState(
    props.account?.email ?? props.initialEmail ?? "",
  );
  const [dialogPage, setDialogPage] = useState<AuthPage>("sign-in");
  const dialogForm = useRef<HTMLFormElement>(null);
  const focusHeading = useRef(false);
  const mode = props.emailLink?.mode ?? props.page ?? dialogPage;

  useEffect(() => {
    if (focusHeading.current) {
      dialogForm.current
        ?.querySelector<HTMLElement>("h2, [data-autofocus]")
        ?.focus();
      focusHeading.current = false;
    }
  }, [dialogPage]);

  return (
    <SignInForm
      key={props.emailLink ? `${mode}:${props.emailLink.tokenHash}` : mode}
      {...props}
      mode={mode}
      email={email}
      onEmailChange={setEmail}
      dialogForm={dialogForm}
      onDialogPage={(page) => {
        focusHeading.current = true;
        setDialogPage(page);
      }}
    />
  );
}

function SignInForm({
  onSignIn,
  account,
  emailLink,
  signInNotice,
  onShowSignIn,
  mode,
  email,
  onEmailChange,
  dialogForm,
  onDialogPage,
}: SignInProps & {
  mode: Mode;
  email: string;
  onEmailChange: (email: string) => void;
  dialogForm: Ref<HTMLFormElement>;
  onDialogPage: (page: AuthPage) => void;
}) {
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(signInNotice ?? "");
  const active = useRef(true);
  const newPassword = mode === "sign-up" || mode === "reset";
  const title = authTitles[mode];
  const submitLabel = {
    "sign-in": account ? "Se reconnecter" : "Se connecter",
    "sign-up": "Créer mon compte",
    forgot: "Envoyer le lien",
    confirm: title,
    reset: "Enregistrer",
  }[mode];

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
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
      if (newPassword && password !== confirmation)
        throw new Error("Les mots de passe ne correspondent pas.");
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
        else if (active.current)
          onShowSignIn?.(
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
        await request("auth/reset-password", "POST", {
          tokenHash: emailLink?.tokenHash,
          password,
        });
        if (active.current)
          onShowSignIn?.(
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
      ref={account ? dialogForm : undefined}
      className={`auth-form form-stack${account ? "" : " public-auth"}`}
      aria-labelledby={
        account && mode === "sign-in" ? undefined : "sign-in-title"
      }
      aria-label={account && mode === "sign-in" ? submitLabel : undefined}
      onSubmit={(event) => void submit(event)}
    >
      {account && mode === "sign-in" ? (
        <p className="auth-description">
          Reconnectez-vous pour reprendre où vous en étiez.
        </p>
      ) : account ? (
        <h2 id="sign-in-title" tabIndex={-1}>
          {title}
        </h2>
      ) : (
        <h1 id="sign-in-title" tabIndex={-1}>
          {title}
        </h1>
      )}
      {mode === "forgot" && (
        <p className="auth-description">
          Nous vous enverrons un lien pour choisir un nouveau mot de passe.
        </p>
      )}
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
          Courriel
          <input
            name="email"
            type="email"
            autoComplete={mode === "sign-in" ? "username" : "email"}
            value={email}
            required
            maxLength={254}
            readOnly={busy || !!account}
            onChange={(event) => onEmailChange(event.target.value)}
          />
        </label>
      )}
      {(mode === "sign-in" || newPassword) && (
        <PasswordField
          label={mode === "reset" ? "Nouveau mot de passe" : "Mot de passe"}
          hint={
            newPassword
              ? `${minimumPasswordLength} caractères ou plus.`
              : undefined
          }
          name="password"
          data-autofocus={account ? "" : undefined}
          autoComplete={newPassword ? "new-password" : "current-password"}
          required
          minLength={newPassword ? minimumPasswordLength : undefined}
          maxLength={maximumPasswordBytes}
          value={password}
          readOnly={busy}
          onChange={(event) => setPassword(event.target.value)}
        />
      )}
      {newPassword && (
        <PasswordField
          label="Confirmer le mot de passe"
          name="passwordConfirmation"
          autoComplete="new-password"
          required
          maxLength={maximumPasswordBytes}
          value={confirmation}
          readOnly={busy}
          onChange={(event) => setConfirmation(event.target.value)}
        />
      )}
      {notice && <p role="status">{notice}</p>}
      <ErrorText>{error}</ErrorText>
      <button className="filled-button" disabled={busy}>
        {submitLabel}
      </button>
      {account ? (
        <button
          type="button"
          className="text-button auth-dialog-link"
          disabled={busy}
          onClick={() =>
            onDialogPage(mode === "sign-in" ? "forgot" : "sign-in")
          }
        >
          {mode === "sign-in"
            ? "Mot de passe oublié ?"
            : "Retour à la connexion"}
        </button>
      ) : (
        <div className="auth-links">
          {mode === "sign-in" ? (
            <a className="text-button" href={authLinks["sign-up"]}>
              Créer un compte
            </a>
          ) : (
            <a className="text-button" href={authLinks["sign-in"]}>
              {mode === "sign-up"
                ? "J’ai déjà un compte"
                : "Retour à la connexion"}
            </a>
          )}
          {(mode === "sign-in" || mode === "reset") && (
            <a className="text-button" href={authLinks.forgot}>
              {mode === "reset"
                ? "Demander un autre lien"
                : "Mot de passe oublié ?"}
            </a>
          )}
        </div>
      )}
    </form>
  );
}
