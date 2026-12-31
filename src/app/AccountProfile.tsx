import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { errorMessage } from "../messages";
import { ErrorText, Modal } from "../ui/common";
import { AvatarCrop } from "./AvatarCrop";
import type { apiClient } from "./client";
import { avatarInputAccept } from "./prepareAvatar";
import {
  accountDeletionConfirmation,
  displayNameError,
  displayNameLimit,
} from "./profile";
import type { Account } from "./schema";

type Request = ReturnType<typeof apiClient>;

export function useAvatar(account: Account, request: Request) {
  const version = account.avatarVersion;
  const [image, setImage] = useState<{ version: string; url: string }>();
  useEffect(() => {
    if (!version) return;
    let alive = true;
    let url: string | undefined;
    void request<Blob>("me/avatar")
      .then((blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setImage({ version, url });
      })
      .catch(() => {
        // Initials remain available when a photo cannot be retrieved.
      });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [version, request]);
  return image && image.version === version ? image.url : undefined;
}

const graphemes = new Intl.Segmenter("fr-CA", { granularity: "grapheme" });

function Avatar({ name, src }: { name: string; src?: string }) {
  const [failedImage, setFailedImage] = useState<string>();
  const words = name.trim().split(/\s+/u);
  const initials = (
    words.length > 1 ? [words[0], words[words.length - 1]] : words
  )
    .map((word) => graphemes.segment(word).containing(0)?.segment ?? "")
    .join("")
    .toLocaleUpperCase("fr-CA");
  return (
    <span className="profile-avatar" aria-hidden="true">
      {src && src !== failedImage ? (
        <img src={src} alt="" onError={() => setFailedImage(src)} />
      ) : (
        initials
      )}
    </span>
  );
}

export function ProfileMenu({
  account,
  avatar,
  busy,
  active,
  onProfile,
  onSignOut,
}: {
  account: Account;
  avatar?: string;
  busy: boolean;
  active: boolean;
  onProfile: () => void;
  onSignOut: () => void;
}) {
  const [openAt, setOpenAt] = useState<"first" | "last">();
  const menuId = useId();
  const triggerId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const last = useRef<HTMLButtonElement>(null);
  const open = !!openAt && !busy;

  useEffect(() => {
    if (!open) return;
    (openAt === "last" ? last : first).current?.focus();
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node))
        setOpenAt(undefined);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, openAt]);

  function closeMenu() {
    setOpenAt(undefined);
    trigger.current?.focus();
  }

  function menuKey(event: KeyboardEvent<HTMLDivElement>) {
    const fromFirst = event.target === first.current;
    switch (event.key) {
      case "Escape":
        closeMenu();
        break;
      case "ArrowDown":
      case "ArrowUp":
        (fromFirst ? last : first).current?.focus();
        break;
      case "Home":
        first.current?.focus();
        break;
      case "End":
        last.current?.focus();
        break;
      case "Tab":
        requestAnimationFrame(() => setOpenAt(undefined));
        return;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <div
      className="profile-menu"
      ref={container}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setOpenAt(undefined);
      }}
    >
      <button
        id={triggerId}
        type="button"
        className="profile-trigger"
        ref={trigger}
        aria-label={`Menu de profil de ${account.displayName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={busy}
        onClick={() => setOpenAt(open ? undefined : "first")}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpenAt(event.key === "ArrowUp" ? "last" : "first");
          }
        }}
      >
        <span className="profile-name" title={account.displayName}>
          {account.displayName}
        </span>
        <Avatar name={account.displayName} src={avatar} />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-labelledby={triggerId}
          className="dropdown-panel profile-dropdown"
          onKeyDown={menuKey}
        >
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            ref={first}
            aria-current={active ? "page" : undefined}
            onClick={() => {
              closeMenu();
              onProfile();
            }}
          >
            Ma cuisine
          </button>
          <button
            type="button"
            role="menuitem"
            className="text-button"
            tabIndex={-1}
            ref={last}
            onClick={() => {
              closeMenu();
              onSignOut();
            }}
          >
            Se déconnecter
          </button>
        </div>
      )}
    </div>
  );
}

export function AccountProfile({
  account,
  avatar,
  request,
  onChange,
}: {
  account: Account;
  avatar?: string;
  request: Request;
  onChange: (account: Account) => void;
}) {
  const [name, setName] = useState(account.displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [photo, setPhoto] = useState<File>();
  const fileInput = useRef<HTMLInputElement>(null);
  const photoHelp = useId();

  async function save(work: () => Promise<Account>, message: string) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      onChange(await work());
      setStatus(message);
    } catch (error) {
      setStatus("");
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const displayName = name.trim();
    if (!displayName) {
      setStatus("");
      setError(displayNameError);
      return;
    }
    void save(async () => {
      const updated = await request<Account>("me", "PATCH", { displayName });
      setName(updated.displayName);
      return updated;
    }, "Nom d’affichage enregistré.");
  }

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setError("");
    setStatus("");
    setPhoto(file);
  }

  return (
    <section className="settings-section form-stack">
      <h2>Compte</h2>
      <div className="settings-controls">
        <div className="profile-photo">
          <Avatar name={account.displayName} src={avatar} />
          <div className="form-stack">
            <input
              ref={fileInput}
              type="file"
              accept={avatarInputAccept}
              hidden
              onChange={upload}
            />
            <div className="actions">
              <button
                type="button"
                className="ghost-button"
                disabled={busy}
                aria-describedby={photoHelp}
                onClick={() => fileInput.current?.click()}
              >
                {account.avatarVersion
                  ? "Remplacer la photo"
                  : "Ajouter une photo"}
              </button>
              {account.avatarVersion && (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void save(
                      () => request<Account>("me/avatar", "DELETE"),
                      "Photo de profil retirée.",
                    )
                  }
                >
                  Retirer la photo
                </button>
              )}
            </div>
            <p className="field-hint" id={photoHelp}>
              JPEG, PNG, WebP, HEIC ou HEIF, jusqu’à 20 Mo.
            </p>
          </div>
        </div>
        <div className="form-stack">
          <div>
            <span className="field-label">Adresse courriel</span>
            <p className="account-email">{account.email}</p>
          </div>
          <form className="profile-rename" onSubmit={rename}>
            <label>
              Nom d’affichage
              <input
                autoComplete="nickname"
                required
                maxLength={displayNameLimit}
                value={name}
                readOnly={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <button
              className="filled-button"
              disabled={busy || name.trim() === account.displayName}
            >
              Enregistrer le nom
            </button>
          </form>
        </div>
      </div>
      {status && <p role="status">{status}</p>}
      <ErrorText>{error}</ErrorText>
      {photo && (
        <AvatarCrop
          file={photo}
          onClose={() => setPhoto(undefined)}
          onSave={async (avatar) => {
            onChange(await request<Account>("me/avatar", "PUT", avatar));
            setStatus("Photo de profil enregistrée.");
          }}
        />
      )}
    </section>
  );
}

export function AccountDeletion({
  busy,
  onDelete,
}: {
  busy: boolean;
  onDelete: (confirmation: string) => Promise<void>;
}) {
  const [confirmation, setConfirmation] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (deleting || confirmation !== accountDeletionConfirmation) return;
    setDeleting(true);
    setError("");
    try {
      await onDelete(confirmation);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="account-deletion">
      <button
        type="button"
        className="text-button danger"
        disabled={busy}
        onClick={() => {
          setError("");
          setConfirmation("");
        }}
      >
        Supprimer mon compte
      </button>
      {confirmation !== undefined && (
        <Modal
          title="Supprimer mon compte"
          className="cookbook-dialog"
          onClose={() => {
            if (!deleting) setConfirmation(undefined);
          }}
        >
          <form className="form-stack" onSubmit={(event) => void submit(event)}>
            <p>
              Votre profil, vos recettes, vos brouillons, votre garde-manger et
              votre liste d’épicerie seront supprimés. Toutes vos sessions
              seront fermées. Cette action est définitive.
            </p>
            <p>Des copies de sauvegarde peuvent subsister jusqu’à 30 jours.</p>
            <label>
              Tapez {accountDeletionConfirmation} pour confirmer.
              <input
                data-autofocus
                autoComplete="off"
                spellCheck={false}
                maxLength={accountDeletionConfirmation.length}
                readOnly={deleting}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </label>
            <ErrorText>{error}</ErrorText>
            {deleting && <p role="status">Suppression du compte en cours…</p>}
            <div className="actions">
              <button
                type="button"
                className="ghost-button"
                disabled={deleting}
                onClick={() => setConfirmation(undefined)}
              >
                Annuler
              </button>
              <button
                type="submit"
                className="filled-button"
                disabled={
                  deleting || confirmation !== accountDeletionConfirmation
                }
              >
                Supprimer définitivement
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
