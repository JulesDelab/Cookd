import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { type Unit, units } from "../domain/model";

export const DialogAnnouncementContext = createContext<{
  message: string;
  id: number;
  visible: boolean;
} | null>(null);

export function Loader({ label = "Chargement" }: { label?: string }) {
  return (
    <div className="loader" role="status">
      <span className="loader-ring" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function Modal({
  title,
  children,
  onClose,
  className,
  dismissBackdrop = false,
  showVisualAnnouncements = true,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  dismissBackdrop?: boolean;
  showVisualAnnouncements?: boolean;
}) {
  const announcement = useContext(DialogAnnouncementContext);
  const ref = useRef<HTMLDialogElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const cancel = (e: Event) => {
      e.preventDefault();
      close.current();
    };
    dialog.addEventListener("cancel", cancel);
    return () => {
      dialog.removeEventListener("cancel", cancel);
      dialog.close();
    };
  }, []);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [title]);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={title}
      onClick={(event) => {
        if (!dismissBackdrop || event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          onClose();
      }}
    >
      <header className="dialog-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon"
          aria-label="Fermer la fenêtre"
          onClick={onClose}
        >
          ×
        </button>
      </header>
      {announcement && (
        <div
          role="status"
          aria-atomic="true"
          className={
            announcement.visible && showVisualAnnouncements
              ? "notice"
              : "sr-only"
          }
        >
          <span key={announcement.id}>{announcement.message}</span>
        </div>
      )}
      {children}
    </dialog>
  );
}
export function ErrorText({ children }: { children?: string }) {
  return children ? (
    <p className="field-error" role="alert">
      {children}
    </p>
  ) : null;
}

export function ErrorNotice({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  if (!message) return null;
  return (
    <div className="notice warning" role="alert">
      {message}
      {onRetry && (
        <button className="secondary" onClick={onRetry}>
          Réessayer
        </button>
      )}
    </div>
  );
}

export function UnitSelect({
  value,
  onChange,
  label = "Unité",
  ariaLabel,
}: {
  value: Unit;
  onChange: (value: Unit) => void;
  label?: string;
  ariaLabel?: string;
}) {
  return (
    <label>
      {label}
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value as Unit)}
      >
        {units.map((u) => (
          <option key={u} value={u}>
            {
              {
                g: "g — grammes",
                ml: "ml — millilitres",
                piece: "unité",
                package: "emballage",
                cup: "Tasse",
                tbsp: "C. à soupe",
                tsp: "C. à thé",
              }[u]
            }
          </option>
        ))}
      </select>
    </label>
  );
}
export function download(
  name: string,
  data: string,
  type = "application/json",
) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function move<T>(array: T[], from: number, to: number): T[] {
  if (to < 0 || to >= array.length) return array;
  const next = [...array];
  const [value] = next.splice(from, 1);
  next.splice(to, 0, value);
  return next;
}
export function OrderButtons({
  index,
  length,
  noun,
  onMove,
  onRemove,
}: {
  index: number;
  length: number;
  noun: string;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  return (
    <div className="row-actions">
      <button
        type="button"
        className="icon"
        aria-label={`Monter ${noun === "step" ? "l’étape" : "l’ingrédient"} ${index + 1}`}
        disabled={index === 0}
        onClick={() => onMove(index - 1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="icon"
        aria-label={`Descendre ${noun === "step" ? "l’étape" : "l’ingrédient"} ${index + 1}`}
        disabled={index === length - 1}
        onClick={() => onMove(index + 1)}
      >
        ↓
      </button>
      <button
        type="button"
        className="text-button"
        aria-label={`Retirer ${noun === "step" ? "l’étape" : "l’ingrédient"} ${index + 1}`}
        onClick={onRemove}
      >
        Retirer
      </button>
    </div>
  );
}
