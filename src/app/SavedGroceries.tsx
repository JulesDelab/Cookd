import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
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
  const [noteDraft, setNoteDraft] = useState("");
  const [failure, setFailure] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const pending = useRef(false);
  const add = useRef<HTMLButtonElement>(null);
  const noteButtonId = useId();
  const noteId = useId();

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

  const returnFocus =
    operation?.kind === "note"
      ? noteButtonId
      : operation?.kind === "edit"
        ? editId(operation.id)
        : operation?.kind === "remove"
          ? removeId(operation.id)
          : undefined;

  function close() {
    setOperation(undefined);
    requestAnimationFrame(() => {
      const control = returnFocus && document.getElementById(returnFocus);
      (control || add.current)?.focus();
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

  const editor = (item: GroceryItem) => (
    <GroceryItemForm
      item={item}
      ingredients={ingredients}
      busy={busy}
      conflict={conflict}
      onCancel={close}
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
      {feedback}
    </GroceryItemForm>
  );

  return (
    <section aria-labelledby="grocery-heading">
      <div className="cookbook-heading cookbook-page-heading grocery-heading">
        <h1 id="grocery-heading">Épicerie</h1>
        <button
          type="button"
          className="secondary"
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
      {list && (
        <>
          {list.items.length === 0 && operation?.kind !== "add" ? (
            <p className="grocery-empty">
              Ajoutez un article pour commencer votre liste.
            </p>
          ) : (
            <ul className="grocery-items" aria-label="Articles d’épicerie">
              {operation?.kind === "add" && (
                <li key={operation.id}>
                  {editor({
                    id: operation.id,
                    ingredientId: null,
                    label: "",
                    amount: null,
                    unit: "piece",
                  })}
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
                            disabled={!!operation}
                            onClick={() => start({ kind: "edit", id: item.id })}
                          >
                            Modifier
                          </button>
                          <button
                            type="button"
                            id={removeId(item.id)}
                            aria-label={"Retirer " + item.label}
                            disabled={!!operation}
                            onClick={() =>
                              start({ kind: "remove", id: item.id })
                            }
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
            </ul>
          )}
          <section
            className="grocery-note"
            aria-labelledby={noteId + "-heading"}
          >
            <div className="cookbook-heading">
              <h2 id={noteId + "-heading"}>Note de la liste</h2>
              {operation?.kind !== "note" && (
                <div className="grocery-actions">
                  <button
                    type="button"
                    id={noteButtonId}
                    disabled={!!operation}
                    onClick={() => {
                      setNoteDraft(list.note);
                      start({ kind: "note" });
                    }}
                  >
                    {list.note ? "Modifier la note" : "Ajouter une note"}
                  </button>
                </div>
              )}
            </div>
            {operation?.kind === "note" ? (
              <form
                aria-busy={busy}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    conflict ||
                    busy ||
                    noteDraft.trim().length > groceryNoteLimit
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
                  id={noteId}
                  aria-labelledby={noteId + "-heading"}
                  autoFocus
                  rows={3}
                  maxLength={groceryNoteLimit}
                  value={noteDraft}
                  readOnly={busy}
                  onChange={(event) => setNoteDraft(event.target.value)}
                />
                {noteDraft.trim().length > groceryNoteLimit && (
                  <ErrorText>
                    Raccourcissez la note à 20 000 caractères ou moins.
                  </ErrorText>
                )}
                {feedback}
                <GrocerySaveActions
                  busy={busy}
                  disabled={
                    conflict || noteDraft.trim().length > groceryNoteLimit
                  }
                  onCancel={close}
                />
              </form>
            ) : (
              list.note && <p className="grocery-note-text">{list.note}</p>
            )}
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
  onCancel: () => void;
}) {
  return (
    <div className="grocery-actions">
      <button type="button" disabled={busy} onClick={onCancel}>
        Annuler
      </button>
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
  onCancel,
  onSave,
  children,
}: {
  item: GroceryItem;
  ingredients: Ingredient[];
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
  const [open, setOpen] = useState(false);
  const fieldId = useId();
  const name = useRef<HTMLInputElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);

  const label = value.label.trim();
  const amount = parseAmount(quantity);
  const nameError = checked && !label;
  const quantityError = checked && !!quantity.trim() && amount === null;
  const options = ingredientNameMatches(value.label, ingredients).map(
    (ingredient) => ({
      key: ingredient.id,
      label: ingredient.name,
      select: () =>
        setValue({
          ...value,
          label: ingredient.name,
          ingredientId: ingredient.id,
          unit:
            ingredient.id === value.ingredientId
              ? value.unit
              : ingredient.defaultUnit,
        }),
    }),
  );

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
    setOpen(false);
    onSave({ ...value, label, amount });
  }

  return (
    <form
      className="grocery-form"
      onSubmit={save}
      aria-busy={busy}
      aria-label={item.label ? "Modifier l’article" : "Ajouter un article"}
    >
      <fieldset className="grocery-fields" disabled={busy}>
        <div className="grocery-name-field">
          <label htmlFor={fieldId + "-name"}>Nom de l’article</label>
          <IngredientNameInput
            id={fieldId + "-name"}
            ref={name}
            autoFocus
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
            onChange={(event) => setQuantity(event.target.value)}
          />
        </label>
        <label>
          Unité
          <select
            value={value.unit}
            onChange={(event) =>
              setValue({ ...value, unit: event.target.value as Unit })
            }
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
          disabled={conflict}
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
