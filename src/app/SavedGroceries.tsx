import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { id, parseAmount, unitLabel, type Ingredient } from "../domain/model";
import { errorMessage } from "../messages";
import { ErrorNotice, ErrorText, Loader, Modal, move } from "../ui/common";
import { IngredientSearchInput } from "../ui/RecipeIngredientInput";
import { QuantityControls } from "../ui/RecipeQuantity";
import { RecipeReorderHandle } from "../ui/RecipeReorderHandle";
import { ApiError, type apiClient } from "./client";
import {
  groceryNoteLimit,
  type GroceryItem,
  type GroceryList,
} from "./grocery";

const amountFormat = new Intl.NumberFormat("fr-CA", {
  maximumSignificantDigits: 12,
});
const smallAmountFormat = new Intl.NumberFormat("fr-CA", {
  notation: "scientific",
  maximumSignificantDigits: 12,
});
const nameId = (item: string) => "grocery-name-" + item;
const quantityId = (item: string) => "grocery-quantity-" + item;

function focusControl(control: string) {
  requestAnimationFrame(() => document.getElementById(control)?.focus());
}

function quantityLabel({ amount, unit }: GroceryItem) {
  if (amount === null)
    return unit === "piece" ? "Quantité" : "— " + unitLabel(unit);
  const format = amount < 0.001 ? smallAmountFormat : amountFormat;
  return format.format(amount) + " " + unitLabel(unit, amount);
}

type WriteFailure = {
  message: string;
  conflict: boolean;
  retry: () => void;
};

export function SavedGroceries({
  request,
  ingredients,
  saveIngredient,
  onRefresh,
}: {
  request: ReturnType<typeof apiClient>;
  ingredients: Ingredient[];
  saveIngredient: (ingredient: Ingredient) => Promise<Ingredient>;
  onRefresh: () => void;
}) {
  const [list, setList] = useState<GroceryList>();
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [entryId, setEntryId] = useState(id);
  const [dropTarget, setDropTarget] = useState<string>();
  const [quantityItem, setQuantityItem] = useState<GroceryItem>();
  const [noteDraft, setNoteDraft] = useState<string>();
  const [failure, setFailure] = useState<WriteFailure>();
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const pending = useRef(false);
  const noteId = useId();
  const editingNote = noteDraft !== undefined;
  const rowsDisabled =
    loading || busy || !!failure || editingNote || !!quantityItem;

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
    if (loading || pending.current || editingNote || quantityItem || failure)
      return;
    setLoading(true);
    setAnnouncement("");
    setRetry((current) => current + 1);
    onRefresh();
  }

  function closeQuantity() {
    if (pending.current || !quantityItem) return;
    setFailure(undefined);
    setQuantityItem(undefined);
    focusControl(quantityId(quantityItem.id));
  }

  function closeNote() {
    if (pending.current) return;
    setFailure(undefined);
    setNoteDraft(undefined);
    focusControl(noteId);
  }

  async function finish(
    work: (version: number) => Promise<GroceryList>,
    message: string,
    onSaved?: () => void,
  ) {
    if (!list || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure(undefined);
    setAnnouncement("");
    try {
      setList(await work(list.version));
      setAnnouncement(message);
      onSaved?.();
    } catch (error) {
      setFailure({
        message: errorMessage(error),
        conflict: error instanceof ApiError && error.status === 409,
        retry: () => void finish(work, message, onSaved),
      });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function writeItem(
    { id, ...item }: GroceryItem,
    message: string,
    onSaved?: () => void,
  ) {
    return finish(
      (version) =>
        request<GroceryList>("grocery-list/" + id, "PUT", { version, item }),
      message,
      onSaved,
    );
  }

  function reorderItems(from: number, to: number) {
    if (!list || rowsDisabled) return;
    const itemIds = move(list.items, from, to).map(({ id }) => id);
    return finish(
      (version) =>
        request<GroceryList>("grocery-list/order", "PUT", { version, itemIds }),
      "Ordre de la liste enregistré.",
    );
  }

  const feedback = failure && (
    <div className="grocery-feedback">
      <ErrorText>
        {failure.conflict
          ? "La liste a changé sur un autre appareil. Charger la dernière version annulera cette modification."
          : failure.message}
      </ErrorText>
      {failure.conflict ? (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            void finish(
              () => request<GroceryList>("grocery-list"),
              "Dernière version chargée.",
              () => {
                setQuantityItem(undefined);
                setNoteDraft(undefined);
                focusControl(editingNote ? noteId : nameId(entryId));
              },
            )
          }
        >
          Charger la dernière version
        </button>
      ) : (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={failure.retry}
        >
          Réessayer
        </button>
      )}
      {!editingNote && !quantityItem && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => setFailure(undefined)}
        >
          Annuler
        </button>
      )}
    </div>
  );

  function renderItem(item: GroceryItem, index: number, adding: boolean) {
    const commitName = (label: string, ingredient?: Ingredient) => {
      const ingredientId = ingredient?.id ?? null;
      if (
        rowsDisabled ||
        (label === item.label && ingredientId === item.ingredientId)
      )
        return;
      const unit =
        ingredient && item.amount === null && item.unit === "piece"
          ? ingredient.defaultUnit
          : item.unit;
      void writeItem(
        { ...item, label, ingredientId, unit },
        adding ? "Article ajouté." : "Article enregistré.",
        () => {
          if (adding) {
            const next = id();
            setEntryId(next);
            focusControl(nameId(next));
          } else focusControl(nameId(item.id));
        },
      );
    };

    return (
      <li
        key={item.id}
        data-entry={adding || undefined}
        data-row-id={adding ? undefined : item.id}
        data-drop-target={!adding && dropTarget === item.id}
      >
        <span className="cookbook-row-number" aria-hidden="true">
          {adding ? "+" : index + 1}
        </span>
        <div>
          <IngredientSearchInput
            id={nameId(item.id)}
            ingredientId={item.ingredientId}
            ingredients={ingredients}
            itemName={item.label}
            label={
              adding ? "Nouvel article" : "Nom de l’article " + (index + 1)
            }
            placeholder={adding ? "Nouvel article" : "Nom de l’article"}
            disabled={rowsDisabled}
            onSelect={(ingredient) => commitName(ingredient.name, ingredient)}
            onCreate={saveIngredient}
            onFreeText={{
              action: adding ? "Ajouter" : "Utiliser",
              save: commitName,
            }}
          />
        </div>
        {!adding && (
          <>
            <button
              type="button"
              id={quantityId(item.id)}
              className="cookbook-quantity"
              aria-label={`Quantité · ${item.label} · ${quantityLabel(item)}`}
              aria-haspopup="dialog"
              disabled={rowsDisabled}
              onClick={() => setQuantityItem(item)}
            >
              {quantityLabel(item)}
            </button>
            <div className="cookbook-row-actions">
              <button
                type="button"
                className="cookbook-remove-row"
                aria-label={"Retirer " + item.label}
                title="Retirer l’article"
                disabled={rowsDisabled}
                onClick={() => {
                  const next = list?.items[index + 1];
                  void finish(
                    (version) =>
                      request<GroceryList>(
                        "grocery-list/" + item.id,
                        "DELETE",
                        { version },
                      ),
                    "Article retiré.",
                    () =>
                      focusControl(
                        next ? quantityId(next.id) : nameId(entryId),
                      ),
                  );
                }}
              >
                ×
              </button>
              <RecipeReorderHandle
                rowId={item.id}
                index={index}
                length={list?.items.length ?? 0}
                noun="l’article"
                disabled={rowsDisabled}
                onPreview={setDropTarget}
                onMove={(to) => reorderItems(index, to)}
              />
            </div>
          </>
        )}
      </li>
    );
  }

  return (
    <section aria-labelledby="grocery-heading">
      <div className="cookbook-heading cookbook-page-heading grocery-heading">
        <h1 id="grocery-heading">Épicerie</h1>
        <button
          type="button"
          className="text-button"
          disabled={rowsDisabled}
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
          <ol
            className="cookbook-editor-list grocery-items"
            aria-label="Articles d’épicerie"
            aria-busy={busy}
          >
            {list.items.map((item, index) => renderItem(item, index, false))}
            {renderItem(
              {
                id: entryId,
                ingredientId: null,
                label: "",
                amount: null,
                unit: "piece",
              },
              list.items.length,
              true,
            )}
          </ol>
          {!editingNote && !quantityItem && feedback}
          <section
            className="grocery-note"
            aria-labelledby={noteId + "-heading"}
          >
            <h2 id={noteId + "-heading"}>Note de la liste</h2>
            <form
              aria-busy={busy}
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  noteDraft === undefined ||
                  failure?.conflict ||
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
                  () => {
                    setNoteDraft(undefined);
                    focusControl(noteId);
                  },
                );
              }}
            >
              <textarea
                id={noteId}
                aria-labelledby={noteId + "-heading"}
                rows={3}
                placeholder="Rappels pour vos achats…"
                maxLength={groceryNoteLimit}
                value={noteDraft ?? list.note}
                readOnly={loading || busy || !!quantityItem || !!failure}
                onChange={(event) => setNoteDraft(event.target.value)}
              />
              {editingNote && (
                <>
                  {feedback}
                  <div className="grocery-actions">
                    <button type="button" disabled={busy} onClick={closeNote}>
                      Annuler
                    </button>
                    <button
                      type="submit"
                      className="grocery-save"
                      disabled={
                        busy ||
                        !!failure ||
                        noteDraft.trim().length > groceryNoteLimit ||
                        noteDraft.trim() === list.note
                      }
                    >
                      Enregistrer
                    </button>
                  </div>
                </>
              )}
            </form>
          </section>
        </>
      )}
      {quantityItem && (
        <GroceryQuantity
          item={quantityItem}
          busy={busy}
          failed={!!failure}
          onClose={closeQuantity}
          onSave={(item) =>
            void writeItem(item, "Quantité enregistrée.", () => {
              setQuantityItem(undefined);
              focusControl(quantityId(item.id));
            })
          }
        >
          {feedback}
        </GroceryQuantity>
      )}
    </section>
  );
}

function GroceryQuantity({
  item,
  busy,
  failed,
  onClose,
  onSave,
  children,
}: {
  item: GroceryItem;
  busy: boolean;
  failed: boolean;
  onClose: () => void;
  onSave: (item: GroceryItem) => void;
  children: ReactNode;
}) {
  const [value, setValue] = useState(
    item.amount === null ? "" : String(item.amount).replace(".", ","),
  );
  const [unit, setUnit] = useState(item.unit);
  const amount = parseAmount(value);
  const invalid = !!value.trim() && amount === null;
  function save() {
    if (busy || failed || invalid) return;
    if (amount === item.amount && unit === item.unit) onClose();
    else onSave({ ...item, amount, unit });
  }
  return (
    <Modal
      title={"Quantité · " + item.label}
      className="cookbook-dialog cookbook-quantity-dialog"
      onClose={onClose}
      dismissBackdrop
    >
      <QuantityControls
        value={value}
        unit={unit}
        onAmount={setValue}
        onUnit={setUnit}
        onClear={() => setValue("")}
        onEnter={save}
        clearLabel="Effacer la quantité"
        cleared={!value.trim()}
        disabled={busy || failed}
      />
      {children}
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={onClose}
        >
          Annuler
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || failed || invalid}
          onClick={save}
        >
          Terminé
        </button>
      </div>
    </Modal>
  );
}
