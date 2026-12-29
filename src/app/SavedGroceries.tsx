import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  id,
  parseAmount,
  unitLabel,
  units,
  type Ingredient,
  type Unit,
} from "../domain/model";
import { errorMessage } from "../messages";
import { ErrorNotice, ErrorText, Loader } from "../ui/common";
import {
  IngredientNameInput,
  ingredientNameMatches,
} from "../ui/IngredientNameInput";
import { ApiError, type apiClient } from "./client";
import {
  groceryLabelLimit,
  groceryNoteLimit,
  type GroceryItem,
  type GroceryList,
} from "./grocery";

type Operation =
  { kind: "add" | "edit" | "remove"; id: string } | { kind: "note" };

const amountFormat = new Intl.NumberFormat("fr-CA", {
  maximumSignificantDigits: 12,
});
const smallAmountFormat = new Intl.NumberFormat("fr-CA", {
  notation: "scientific",
  maximumSignificantDigits: 12,
});
const editId = (item: string) => "grocery-edit-" + item;
const removeId = (item: string) => "grocery-remove-" + item;
const newItem = (): GroceryItem => ({
  id: id(),
  ingredientId: null,
  label: "",
  amount: null,
  unit: "piece",
});

export function SavedGroceries({
  request,
  ingredients,
  onRefresh,
}: {
  request: ReturnType<typeof apiClient>;
  ingredients: Ingredient[];
  onRefresh: () => void;
}) {
  const [list, setList] = useState<GroceryList>();
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [operation, setOperation] = useState<Operation>();
  const [entry, setEntry] = useState(newItem);
  const [noteDraft, setNoteDraft] = useState("");
  const [failure, setFailure] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const pending = useRef(false);
  const entryName = useRef<HTMLInputElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const noteId = useId();

  useEffect(() => {
    let current = true;
    setLoadError("");
    void request<GroceryList>("grocery-list")
      .then(
        (fresh) => {
          if (current) {
            setList(fresh);
            if (retry) setAnnouncement("Liste actualisée.");
          }
        },
        (error: unknown) => {
          if (current) setLoadError(errorMessage(error));
        },
      )
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [request, retry]);

  function refresh() {
    if (loading || pending.current || operation) return;
    setLoading(true);
    setAnnouncement("");
    setRetry((current) => current + 1);
    onRefresh();
  }

  function start(next: Operation) {
    setFailure("");
    setConflict(false);
    setAnnouncement("");
    setOperation(next);
  }

  const returnFocus =
    operation?.kind === "edit"
      ? editId(operation.id)
      : operation?.kind === "remove"
        ? removeId(operation.id)
        : undefined;

  function close() {
    if (operation?.kind === "add") setEntry(newItem());
    setOperation(undefined);
    requestAnimationFrame(() => {
      if (operation?.kind === "note") {
        noteField.current?.focus();
        return;
      }
      const control = returnFocus && document.getElementById(returnFocus);
      (control || entryName.current)?.focus();
    });
  }

  async function finish(
    work: (version: number) => Promise<GroceryList>,
    message: string,
  ) {
    if (!list || !operation || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure("");
    try {
      setList(await work(list.version));
      setAnnouncement(message);
      close();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setConflict(true);
      else setFailure(errorMessage(error));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const feedback = (failure || conflict) && (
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
            onClick={() =>
              void finish(
                () => request<GroceryList>("grocery-list"),
                "Dernière version chargée.",
              )
            }
          >
            Charger la dernière version
          </button>
        </>
      )}
      <ErrorText>{failure}</ErrorText>
    </div>
  );

  const editor = (item: GroceryItem, adding = false) => (
    <GroceryItemForm
      key={item.id}
      item={item}
      ingredients={ingredients}
      busy={busy}
      conflict={conflict && (!adding || operation?.kind === "add")}
      adding={adding}
      disabled={loading || (adding && !!operation && operation.kind !== "add")}
      nameRef={adding ? entryName : undefined}
      onEditing={
        adding
          ? () => {
              if (!operation) start({ kind: "add", id: item.id });
            }
          : undefined
      }
      onCancel={!adding || operation?.kind === "add" ? close : undefined}
      onSave={({ id, ...fields }) =>
        void finish(
          (version) =>
            request<GroceryList>("grocery-list/" + id, "PUT", {
              version,
              item: fields,
            }),
          "Article enregistré.",
        )
      }
    >
      {(!adding || operation?.kind === "add") && feedback}
    </GroceryItemForm>
  );

  return (
    <section aria-labelledby="grocery-heading">
      <div className="cookbook-heading cookbook-page-heading grocery-heading">
        <h1 id="grocery-heading">Épicerie</h1>
        <button
          type="button"
          className="text-button"
          disabled={loading || busy || !!operation}
          onClick={refresh}
        >
          Actualiser la page
        </button>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <ErrorNotice message={loadError} onRetry={refresh} />
      {!list && !loadError && (
        <Loader label="Chargement de votre liste d’épicerie" />
      )}
      {list && (
        <>
          <ul className="grocery-items" aria-label="Articles d’épicerie">
            {list.items.length === 0 && operation?.kind !== "add" && (
              <li className="grocery-empty">
                Ajoutez un article pour commencer votre liste.
              </li>
            )}
            {list.items.map((item) => {
              const active =
                operation &&
                operation.kind !== "note" &&
                operation.id === item.id
                  ? operation.kind
                  : undefined;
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
                      <strong className="grocery-item-name">
                        {item.label}
                      </strong>
                      <span className="grocery-amount">
                        {item.amount === null ? (
                          <>
                            <span aria-hidden="true">—</span>
                            <span className="sr-only">
                              Quantité non précisée
                            </span>
                          </>
                        ) : (
                          format.format(item.amount)
                        )}{" "}
                        {unitLabel(item.unit, item.amount ?? 1)}
                      </span>
                      <div className="grocery-actions">
                        <button
                          type="button"
                          id={editId(item.id)}
                          aria-label={"Modifier " + item.label}
                          disabled={loading || !!operation}
                          onClick={() => start({ kind: "edit", id: item.id })}
                        >
                          Modifier
                        </button>
                        <button
                          type="button"
                          id={removeId(item.id)}
                          aria-label={"Retirer " + item.label}
                          disabled={loading || !!operation}
                          onClick={() => start({ kind: "remove", id: item.id })}
                        >
                          Retirer
                        </button>
                      </div>
                    </div>
                  )}
                  {active === "remove" && (
                    <div className="grocery-confirm">
                      <p>Retirer « {item.label} » de la liste?</p>
                      <div className="grocery-actions">
                        <button
                          type="button"
                          autoFocus
                          disabled={busy}
                          onClick={close}
                        >
                          Annuler
                        </button>
                        <button
                          type="button"
                          disabled={busy || conflict}
                          onClick={() =>
                            void finish(
                              (version) =>
                                request<GroceryList>(
                                  "grocery-list/" + item.id,
                                  "DELETE",
                                  { version },
                                ),
                              "Article retiré.",
                            )
                          }
                        >
                          Retirer l’article
                        </button>
                      </div>
                      {feedback}
                    </div>
                  )}
                </li>
              );
            })}
            <li className="grocery-entry">{editor(entry, true)}</li>
          </ul>
          <section
            className="grocery-note"
            aria-labelledby={noteId + "-heading"}
          >
            <div className="cookbook-heading">
              <h2 id={noteId + "-heading"}>Note de la liste</h2>
            </div>
            <form
              aria-busy={busy}
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  operation?.kind !== "note" ||
                  conflict ||
                  busy ||
                  noteDraft.trim().length > groceryNoteLimit ||
                  noteDraft.trim() === list.note
                )
                  return;
                void finish(
                  (version) =>
                    request<GroceryList>("grocery-list", "PATCH", {
                      version,
                      note: noteDraft.trim(),
                    }),
                  "Note enregistrée.",
                );
              }}
            >
              <textarea
                ref={noteField}
                id={noteId}
                aria-labelledby={noteId + "-heading"}
                rows={3}
                placeholder="Rappels pour vos achats…"
                maxLength={groceryNoteLimit}
                value={operation?.kind === "note" ? noteDraft : list.note}
                readOnly={
                  loading || busy || (!!operation && operation.kind !== "note")
                }
                onChange={(event) => {
                  if (!operation) start({ kind: "note" });
                  setNoteDraft(event.target.value);
                }}
              />
              {operation?.kind === "note" && (
                <>
                  {noteDraft.trim().length > groceryNoteLimit && (
                    <ErrorText>
                      Raccourcissez la note à 20 000 caractères ou moins.
                    </ErrorText>
                  )}
                  {feedback}
                  <GrocerySaveActions
                    busy={busy}
                    disabled={
                      conflict ||
                      noteDraft.trim().length > groceryNoteLimit ||
                      noteDraft.trim() === list.note
                    }
                    onCancel={close}
                  />
                </>
              )}
            </form>
          </section>
        </>
      )}
    </section>
  );
}

function GrocerySaveActions({
  busy,
  disabled,
  onCancel,
}: {
  busy: boolean;
  disabled: boolean;
  onCancel?: () => void;
}) {
  return (
    <div className="grocery-actions">
      {onCancel && (
        <button type="button" disabled={busy} onClick={onCancel}>
          Annuler
        </button>
      )}
      <button
        type="submit"
        className="grocery-save"
        disabled={busy || disabled}
      >
        Enregistrer
      </button>
    </div>
  );
}

function GroceryItemForm({
  item,
  ingredients,
  busy,
  conflict,
  adding,
  disabled,
  nameRef,
  onEditing,
  onCancel,
  onSave,
  children,
}: {
  item: GroceryItem;
  ingredients: Ingredient[];
  busy: boolean;
  conflict: boolean;
  adding: boolean;
  disabled: boolean;
  nameRef?: RefObject<HTMLInputElement | null>;
  onEditing?: () => void;
  onCancel?: () => void;
  onSave: (item: GroceryItem) => void;
  children: ReactNode;
}) {
  const [value, setValue] = useState(item);
  const [quantity, setQuantity] = useState(
    item.amount === null ? "" : String(item.amount).replace(".", ","),
  );
  const [checked, setChecked] = useState(false);
  const [open, setOpen] = useState(false);
  const fieldId = useId();
  const localName = useRef<HTMLInputElement>(null);
  const name = nameRef ?? localName;
  const amountInput = useRef<HTMLInputElement>(null);

  const label = value.label.trim();
  const amount = parseAmount(quantity);
  const nameError = checked && !label;
  const quantityError = checked && !!quantity.trim() && amount === null;
  const options = ingredientNameMatches(value.label, ingredients).map(
    (ingredient) => ({
      key: ingredient.id,
      label: ingredient.name,
      select: () => {
        onEditing?.();
        setValue({
          ...value,
          label: ingredient.name,
          ingredientId: ingredient.id,
          unit:
            ingredient.id === value.ingredientId
              ? value.unit
              : ingredient.defaultUnit,
        });
      },
    }),
  );

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled || conflict) return;
    setChecked(true);
    if (!label) {
      name.current?.focus();
      return;
    }
    if (quantity.trim() && amount === null) {
      amountInput.current?.focus();
      return;
    }
    setOpen(false);
    onSave({ ...value, label, amount });
  }

  return (
    <form
      className="grocery-form"
      onSubmit={save}
      aria-busy={busy}
      aria-label={adding ? "Nouvel article" : "Modifier l’article"}
    >
      <fieldset className="grocery-fields" disabled={busy || disabled}>
        <div className="grocery-name-field">
          <label htmlFor={fieldId + "-name"}>Nom de l’article</label>
          <IngredientNameInput
            id={fieldId + "-name"}
            ref={name}
            autoFocus={!adding}
            placeholder={adding ? "Nouvel article" : undefined}
            maxLength={groceryLabelLimit}
            open={open}
            setOpen={setOpen}
            openOnFocus={false}
            options={options}
            value={value.label}
            aria-required="true"
            aria-invalid={nameError}
            aria-describedby={nameError ? fieldId + "-name-error" : undefined}
            onChange={(label) => {
              onEditing?.();
              const linked = ingredients.find(
                (ingredient) => ingredient.id === value.ingredientId,
              );
              setValue({
                ...value,
                label,
                ingredientId: null,
                unit: value.unit === linked?.defaultUnit ? "piece" : value.unit,
              });
            }}
          />
        </div>
        <label>
          Quantité
          <input
            ref={amountInput}
            inputMode="decimal"
            maxLength={250}
            value={quantity}
            aria-invalid={quantityError}
            aria-describedby={
              quantityError ? fieldId + "-amount-error" : undefined
            }
            onChange={(event) => {
              onEditing?.();
              setQuantity(event.target.value);
            }}
          />
        </label>
        <label>
          Unité
          <select
            value={value.unit}
            onChange={(event) => {
              onEditing?.();
              setValue({ ...value, unit: event.target.value as Unit });
            }}
          >
            {units.map((unit) => (
              <option key={unit} value={unit}>
                {unitLabel(unit)}
              </option>
            ))}
          </select>
        </label>
        <GrocerySaveActions
          busy={busy}
          disabled={conflict || (adding && !label)}
          onCancel={onCancel}
        />
      </fieldset>
      {nameError && (
        <p id={fieldId + "-name-error"} className="field-error" role="alert">
          Entrez un nom pour l’article.
        </p>
      )}
      {quantityError && (
        <p id={fieldId + "-amount-error"} className="field-error" role="alert">
          Entrez une quantité supérieure à zéro, jusqu’à 1 000 000 000 000.
        </p>
      )}
      {children}
    </form>
  );
}
