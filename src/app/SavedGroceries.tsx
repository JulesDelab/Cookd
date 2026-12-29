import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { id, parseAmount, unitLabel, type Ingredient } from "../domain/model";
import { errorMessage } from "../messages";
import { ErrorNotice, ErrorText, Loader, UnitSelect } from "../ui/common";
import { IngredientPicker } from "../ui/IngredientPicker";
import { ApiError, type apiClient } from "./client";
import {
  groceryDescriptionLimit,
  groceryLabelLimit,
  type GroceryItem,
  type GroceryList,
} from "./grocery";

type Operation = { kind: "add" | "edit" | "remove"; id: string };

const amountFormat = new Intl.NumberFormat("fr-CA", {
  maximumSignificantDigits: 12,
});
const smallAmountFormat = new Intl.NumberFormat("fr-CA", {
  notation: "scientific",
  maximumSignificantDigits: 12,
});

export function SavedGroceries({
  request,
  ingredients,
}: {
  request: ReturnType<typeof apiClient>;
  ingredients: Ingredient[];
}) {
  const [list, setList] = useState<GroceryList>();
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [operation, setOperation] = useState<Operation>();
  const [failure, setFailure] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const add = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);

  useEffect(() => {
    let current = true;
    setLoadError("");
    void request<GroceryList>("grocery-list").then(
      (fresh) => {
        if (current) setList(fresh);
      },
      (error: unknown) => {
        if (current) setLoadError(errorMessage(error));
      },
    );
    return () => {
      current = false;
    };
  }, [request, retry]);

  function start(next: Operation) {
    setFailure("");
    setConflict(false);
    setAnnouncement("");
    setOperation(next);
  }

  function close(focusId?: string) {
    setOperation(undefined);
    requestAnimationFrame(() => {
      const control = focusId && document.getElementById(focusId);
      (control || add.current)?.focus();
    });
  }

  async function finish(method: "PUT" | "DELETE" | "GET", item?: GroceryItem) {
    if (!list || !operation || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure("");
    try {
      const path = `grocery-list/${operation.id}`;
      const version = list.version;
      let fresh: GroceryList;
      if (method === "GET") {
        fresh = await request<GroceryList>("grocery-list");
      } else if (item) {
        const { id, ...fields } = item;
        fresh = await request<GroceryList>(`grocery-list/${id}`, method, {
          version,
          item: fields,
        });
      } else {
        fresh = await request<GroceryList>(path, method, { version });
      }
      setList(fresh);
      setAnnouncement(
        method === "GET"
          ? "Dernière version chargée."
          : method === "DELETE"
            ? "Article retiré."
            : "Article enregistré.",
      );
      close(
        method !== "DELETE" && operation.kind !== "add"
          ? `grocery-edit-${operation.id}`
          : undefined,
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
      } else {
        setFailure(errorMessage(error));
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const feedback = operation && (
    <div className="grocery-feedback">
      {conflict && (
        <>
          <ErrorText>
            La liste a changé sur un autre appareil. Charger la dernière version
            annulera cette modification.
          </ErrorText>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void finish("GET")}
          >
            Charger la dernière version
          </button>
        </>
      )}
      <ErrorText>{failure}</ErrorText>
    </div>
  );

  const editor = (item: GroceryItem) => (
    <GroceryItemForm
      item={item}
      ingredients={ingredients}
      adding={operation?.kind === "add"}
      busy={busy}
      conflict={conflict}
      onCancel={() =>
        close(
          operation?.kind === "edit" ? `grocery-edit-${item.id}` : undefined,
        )
      }
      onSave={(next) => void finish("PUT", next)}
    >
      {feedback}
    </GroceryItemForm>
  );

  return (
    <section
      className="cookbook grocery-page"
      aria-labelledby="grocery-heading"
    >
      <div className="cookbook-heading cookbook-page-heading">
        <h1 id="grocery-heading">Épicerie</h1>
        <button
          type="button"
          className="primary"
          ref={add}
          disabled={!list || !!operation}
          onClick={() => start({ kind: "add", id: id() })}
        >
          Ajouter un article
        </button>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <ErrorNotice message={loadError} onRetry={() => setRetry(retry + 1)} />
      {!list && !loadError && (
        <Loader label="Chargement de votre liste d’épicerie" />
      )}
      {operation?.kind === "add" &&
        editor({
          id: operation.id,
          ingredientId: null,
          label: "",
          amount: null,
          unit: "piece",
          description: null,
        })}
      {list?.items.length === 0 && !operation && (
        <p className="grocery-empty">
          Ajoutez un article pour commencer votre liste.
        </p>
      )}
      {!!list?.items.length && (
        <ul className="grocery-items" aria-label="Articles d’épicerie">
          {list.items.map((item) => {
            const active =
              operation?.id === item.id ? operation.kind : undefined;
            const format =
              item.amount !== null && item.amount < 0.001
                ? smallAmountFormat
                : amountFormat;
            return (
              <li key={item.id}>
                {active === "edit" ? (
                  editor(item)
                ) : (
                  <div className="grocery-row">
                    <div className="grocery-item-text">
                      <strong>{item.label}</strong>
                      {item.description && <p>{item.description}</p>}
                    </div>
                    <span className="grocery-amount">
                      {item.amount === null ? (
                        <>
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">Quantité non précisée</span>
                        </>
                      ) : (
                        format.format(item.amount)
                      )}{" "}
                      <span>{unitLabel(item.unit, item.amount ?? 1)}</span>
                    </span>
                    <div className="grocery-actions">
                      <button
                        type="button"
                        id={`grocery-edit-${item.id}`}
                        aria-label={`Modifier ${item.label}`}
                        disabled={!!operation}
                        onClick={() => start({ kind: "edit", id: item.id })}
                      >
                        Modifier
                      </button>
                      <button
                        type="button"
                        id={`grocery-remove-${item.id}`}
                        aria-label={`Retirer ${item.label}`}
                        disabled={!!operation}
                        onClick={() => start({ kind: "remove", id: item.id })}
                      >
                        Retirer
                      </button>
                    </div>
                  </div>
                )}
                {active === "remove" && (
                  <div className="grocery-form">
                    <p>Retirer « {item.label} » de la liste?</p>
                    {feedback}
                    <div className="actions">
                      <button
                        type="button"
                        className="secondary"
                        autoFocus
                        disabled={busy}
                        onClick={() => close(`grocery-remove-${item.id}`)}
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        className="danger-button"
                        disabled={busy || conflict}
                        onClick={() => void finish("DELETE")}
                      >
                        {busy ? "Retrait…" : "Retirer l’article"}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function GroceryItemForm({
  item,
  ingredients,
  adding,
  busy,
  conflict,
  onCancel,
  onSave,
  children,
}: {
  item: GroceryItem;
  ingredients: Ingredient[];
  adding: boolean;
  busy: boolean;
  conflict: boolean;
  onCancel: () => void;
  onSave: (item: GroceryItem) => void;
  children: ReactNode;
}) {
  const [value, setValue] = useState(item);
  const [quantity, setQuantity] = useState(
    item.amount === null ? "" : String(item.amount).replace(".", ","),
  );
  const [checked, setChecked] = useState(false);
  const fieldId = useId();
  const name = useRef<HTMLInputElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);

  const label = value.label.trim();
  const amount = parseAmount(quantity);
  const nameError = checked && !label;
  const quantityError = checked && !!quantity.trim() && amount === null;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict) return;
    setChecked(true);
    if (!label) {
      name.current?.focus();
      return;
    }
    if (quantity.trim() && amount === null) {
      amountInput.current?.focus();
      return;
    }
    onSave({
      ...value,
      label,
      amount,
      description: value.description?.trim() || null,
    });
  }

  return (
    <form
      className="grocery-form"
      onSubmit={save}
      aria-labelledby={`${fieldId}-title`}
    >
      <h2 id={`${fieldId}-title`}>
        {adding ? "Nouvel article" : "Modifier l’article"}
      </h2>
      <fieldset disabled={busy}>
        <div className="grocery-fields">
          <label>
            Nom de l’article
            <input
              ref={name}
              autoFocus
              maxLength={groceryLabelLimit}
              value={value.label}
              aria-required="true"
              aria-invalid={nameError}
              aria-describedby={nameError ? `${fieldId}-name-error` : undefined}
              onChange={(event) =>
                setValue({ ...value, label: event.target.value })
              }
            />
            {nameError && (
              <span
                id={`${fieldId}-name-error`}
                className="field-error"
                role="alert"
              >
                Entrez un nom pour l’article.
              </span>
            )}
          </label>
          <label>
            Quantité (facultatif)
            <input
              ref={amountInput}
              inputMode="decimal"
              maxLength={250}
              value={quantity}
              aria-invalid={quantityError}
              aria-describedby={
                quantityError ? `${fieldId}-amount-error` : undefined
              }
              onChange={(event) => setQuantity(event.target.value)}
            />
            {quantityError && (
              <span
                id={`${fieldId}-amount-error`}
                className="field-error"
                role="alert"
              >
                Entrez une quantité supérieure à zéro, jusqu’à 1 000 000 000
                000.
              </span>
            )}
          </label>
          <UnitSelect
            value={value.unit}
            onChange={(unit) => setValue({ ...value, unit })}
          />
          <label className="grocery-description-field">
            Description (facultatif)
            <textarea
              rows={2}
              maxLength={groceryDescriptionLimit}
              value={value.description ?? ""}
              onChange={(event) =>
                setValue({ ...value, description: event.target.value })
              }
            />
          </label>
        </div>
        <div className="grocery-link">
          <IngredientPicker
            ingredients={ingredients}
            value={value.ingredientId ?? ""}
            onChange={(ingredientId) => {
              const ingredient = ingredients.find(
                (candidate) => candidate.id === ingredientId,
              );
              if (!ingredient || ingredient.id === value.ingredientId) return;
              const previous = ingredients.find(
                (candidate) => candidate.id === value.ingredientId,
              );
              setValue({
                ...value,
                ingredientId,
                label:
                  !label || label === previous?.name ? ingredient.name : label,
                unit: ingredient.defaultUnit,
              });
            }}
          />
          {value.ingredientId && (
            <button
              type="button"
              className="secondary"
              onClick={() => setValue({ ...value, ingredientId: null })}
            >
              Retirer le lien
            </button>
          )}
        </div>
      </fieldset>
      {children}
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Annuler
        </button>
        <button type="submit" className="primary" disabled={busy || conflict}>
          {busy ? "Enregistrement…" : "Enregistrer l’article"}
        </button>
      </div>
    </form>
  );
}
