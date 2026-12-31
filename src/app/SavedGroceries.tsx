import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  displayNumber,
  id,
  parseAmount,
  unitLabel,
  type Ingredient,
  type Quantity,
  type Scaling,
} from "../domain/model";
import { resolveSession } from "../domain/sessions";
import type { Measures } from "../domain/units";
import { calculationMessage, errorMessage } from "../messages";
import { ErrorNotice, ErrorText, Loader, Modal, move } from "../ui/common";
import { IngredientSearchInput } from "../ui/RecipeIngredientInput";
import { QuantityControls } from "../ui/RecipeQuantity";
import { QuantityDetails } from "../ui/QuantityDetails";
import { RecipeActions } from "../ui/RecipeActions";
import { RecipeReorderHandle } from "../ui/RecipeReorderHandle";
import { ApiError, type apiClient } from "./client";
import {
  groceryNoteLimit,
  type GroceryArticle,
  type GroceryChecks,
  type GroceryItem,
  type GroceryItemInput,
  type GroceryList,
  type GroceryRecipe,
  type GroceryShoppingLine,
} from "./grocery";
import { groceryBrowserStorage } from "./groceryBrowser";
import { parseGroceryPaste } from "./groceryPaste";
import { groceryPurchases, retainGroceryChecks } from "./groceryPurchases";
import type { PreferenceState } from "./planning";
import {
  editorIngredient,
  type Ingredient as StoredIngredient,
  type RecipeSummary,
} from "./schema";
import type { RecipePage } from "./useCookbook";

const amountFormat = new Intl.NumberFormat("fr-CA", {
  maximumSignificantDigits: 12,
});
const smallAmountFormat = new Intl.NumberFormat("fr-CA", {
  notation: "scientific",
  maximumSignificantDigits: 12,
});
const nameId = (item: string) => "grocery-name-" + item;
const quantityId = (item: string) => "grocery-quantity-" + item;
const recipeToggleId = (item: string) => "grocery-recipe-" + item;
const checkId = (key: string) => "grocery-check-" + key;

function focusControl(control: string) {
  requestAnimationFrame(() => document.getElementById(control)?.focus());
}

function quantityLabel({ amount, unit }: Quantity) {
  if (amount === null)
    return unit === "piece" ? "Quantité" : "— " + unitLabel(unit);
  const format = amount < 0.001 ? smallAmountFormat : amountFormat;
  return format.format(amount) + " " + unitLabel(unit, amount);
}

type QuantityEdit = {
  control: string;
  title: string;
  amount: number | null;
  unit?: Quantity["unit"];
  save: (value: Quantity) => GroceryItemInput | string;
  optional?: boolean;
};

type WriteFailure = {
  message: string;
  conflict: boolean;
  retry: () => void;
};

export function SavedGroceries({
  accountId,
  request,
  ingredients,
  measures,
  saveIngredient,
  refreshIngredients,
  acceptPreferences,
  onFooterHeightChange,
}: {
  accountId: string;
  request: ReturnType<typeof apiClient>;
  ingredients: Ingredient[];
  measures: Measures;
  saveIngredient: (
    ingredient: Ingredient,
    expected?: StoredIngredient,
  ) => Promise<Ingredient>;
  refreshIngredients: () => Promise<void>;
  acceptPreferences: (settings: PreferenceState) => void;
  onFooterHeightChange: (height: number) => void;
}) {
  const [list, setList] = useState<GroceryList>();
  const [localShopping, setLocalShopping] = useState<{
    subtractPantry: boolean;
    plan: ReturnType<typeof groceryPurchases>;
    checks: GroceryChecks;
  }>();
  const browserStorage = useMemo(
    () => groceryBrowserStorage(accountId),
    [accountId],
  );
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState<{ ingredients: boolean }>();
  const [loading, setLoading] = useState(true);
  const [entryId, setEntryId] = useState(id);
  const [dropTarget, setDropTarget] = useState<string>();
  const [quantityItem, setQuantityItem] = useState<QuantityEdit>();
  const [expandedRecipes, setExpandedRecipes] = useState<string[]>([]);
  const [pasteDraft, setPasteDraft] = useState<string>();
  const [pasteError, setPasteError] = useState("");
  const [noteDraft, setNoteDraft] = useState<string>();
  const [failure, setFailure] = useState<WriteFailure>();
  const [busy, setBusy] = useState(false);
  const [finishTarget, setFinishTarget] = useState<{
    version: number;
    shoppingRunId: string;
  }>();
  const [finishError, setFinishError] = useState("");
  const [finishConflict, setFinishConflict] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const pending = useRef(false);
  const reading = useRef(true);
  const noteId = useId();
  const modeId = useId();
  const pasteId = useId();
  const tasteId = useId();
  const finishId = useId();
  const ready = list?.state === "READY";
  const shopping = list?.shopping;
  const tasteOnly = (line: GroceryShoppingLine) =>
    line.toTaste && line.amount === null;
  const lines = localShopping?.plan.lines ?? [];
  const tasteLines = lines.filter(tasteOnly);
  const mainLines = lines.filter((line) => !tasteOnly(line));
  const checkedCount = Object.keys(localShopping?.checks ?? {}).length;
  const progress =
    lines.length === 0
      ? "Aucun article à cocher."
      : checkedCount === lines.length
        ? "Tous les articles sont cochés."
        : `${checkedCount} ${checkedCount > 1 ? "articles cochés" : "article coché"} sur ${lines.length}`;
  const subtractPantry = localShopping?.subtractPantry ?? false;
  const editingNote = noteDraft !== undefined;
  const pasting = pasteDraft !== undefined;
  const shoppingControlsDisabled = refreshRequired || busy || !!failure;
  const rowsDisabled =
    loading || shoppingControlsDisabled || editingNote || !!quantityItem;
  const searchRecipes = useCallback(
    async (query: string) => {
      const params = new URLSearchParams({ q: query });
      return (await request<RecipePage>("recipes?" + params)).items;
    },
    [request],
  );

  useEffect(() => {
    if (shopping) acceptPreferences(shopping.settings);
  }, [shopping, acceptPreferences]);

  const acceptList = useCallback(
    (fresh: GroceryList) => {
      const { shoppingRunId, shopping } = fresh;
      const saved = browserStorage.progress();
      let plan: ReturnType<typeof groceryPurchases> | undefined;
      if (shopping && shoppingRunId) {
        const subtractPantry = browserStorage.deductions(
          shopping.settings.preferences.subtractPantry,
        );
        plan = groceryPurchases(
          { ...shopping, items: fresh.items },
          subtractPantry,
        );
        const checks = retainGroceryChecks(
          saved?.runId === shoppingRunId ? saved.checks : {},
          plan.purchases,
        );
        browserStorage.saveProgress(shoppingRunId, checks);
        setLocalShopping({ subtractPantry, plan, checks });
      } else {
        if (saved && shoppingRunId && saved.runId !== shoppingRunId)
          browserStorage.saveProgress(shoppingRunId, {});
        setLocalShopping(undefined);
      }
      setList(fresh);
      setRefreshRequired(false);
      return plan;
    },
    [browserStorage],
  );

  useEffect(() => {
    let current = true;
    setLoadError("");
    void Promise.all([
      request<GroceryList>("grocery-list"),
      reload?.ingredients ? refreshIngredients() : undefined,
    ])
      .then(
        ([fresh]) => {
          if (current) {
            acceptList(fresh);
            if (reload) setAnnouncement("Liste actualisée.");
          }
        },
        (error: unknown) => {
          if (current) setLoadError(errorMessage(error));
        },
      )
      .finally(() => {
        if (current) {
          reading.current = false;
          setLoading(false);
        }
      });
    return () => {
      current = false;
    };
  }, [request, reload, refreshIngredients, acceptList]);

  const refresh = useCallback(
    (ingredients: boolean) => {
      if (
        reading.current ||
        pending.current ||
        editingNote ||
        quantityItem ||
        pasting ||
        failure ||
        finishTarget
      )
        return;
      reading.current = true;
      setLoading(true);
      setAnnouncement("");
      setReload({ ingredients });
    },
    [editingNote, quantityItem, pasting, failure, finishTarget],
  );

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === "visible") refresh(false);
    };
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [refresh]);

  useEffect(() => {
    if (finishConflict && !loading && !loadError)
      focusControl(ready ? finishId : modeId);
  }, [finishConflict, loading, loadError, ready, finishId, modeId]);

  function closeQuantity() {
    if (pending.current || !quantityItem) return;
    setFailure(undefined);
    setQuantityItem(undefined);
    focusControl(quantityItem.control);
  }

  function closeNote() {
    if (pending.current) return;
    setFailure(undefined);
    setNoteDraft(undefined);
    focusControl(noteId);
  }

  function closePaste() {
    if (pending.current) return;
    setFailure(undefined);
    setPasteDraft(undefined);
    setPasteError("");
    focusControl(pasteId);
  }

  async function finish(
    work: (version: number) => Promise<GroceryList>,
    message: string,
    onSaved?: (
      fresh: GroceryList,
      plan: ReturnType<typeof groceryPurchases> | undefined,
    ) => void,
  ) {
    if (!list || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure(undefined);
    setAnnouncement("");
    try {
      const fresh = await work(list.version);
      const plan = acceptList(fresh);
      setAnnouncement(message);
      onSaved?.(fresh, plan);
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

  function closeFinish() {
    if (pending.current) return;
    setFinishTarget(undefined);
    setFinishError("");
    focusControl(finishId);
  }

  async function finishShopping() {
    if (!finishTarget || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFinishError("");
    try {
      const fresh = await request<GroceryList>(
        "grocery-list/finish",
        "POST",
        finishTarget,
      );
      acceptList(fresh);
      setFinishTarget(undefined);
      setAnnouncement("Achats terminés.");
      focusControl(modeId);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setFinishTarget(undefined);
        setFinishConflict(true);
        setRefreshRequired(true);
        reading.current = true;
        setLoading(true);
        setReload({ ingredients: false });
      } else {
        setFinishError(errorMessage(error));
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function changeCheck(key: string, checked: boolean) {
    if (shoppingControlsDisabled || !localShopping || !list?.shoppingRunId)
      return;
    const purchase = localShopping.plan.purchases.get(key);
    if (!purchase) return;
    const checks = { ...localShopping.checks };
    if (checked) checks[key] = purchase;
    else delete checks[key];
    browserStorage.saveChecks(list.shoppingRunId, checks);
    setLocalShopping({ ...localShopping, checks });
  }

  function changeDeductions() {
    if (
      shoppingControlsDisabled ||
      !localShopping ||
      !shopping ||
      !list?.shoppingRunId
    )
      return;
    const subtractPantry = !localShopping.subtractPantry;
    const plan = groceryPurchases(
      { ...shopping, items: list.items },
      subtractPantry,
    );
    const checks = retainGroceryChecks(localShopping.checks, plan.purchases);
    browserStorage.saveDeductions(subtractPantry);
    browserStorage.saveChecks(list.shoppingRunId, checks);
    setLocalShopping({ subtractPantry, plan, checks });
    setAnnouncement(
      subtractPantry
        ? "Les provisions sont soustraites."
        : "Les quantités complètes sont affichées.",
    );
  }

  function writeItem(
    { id, ...item }: GroceryItemInput,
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

  function resetEntry() {
    const next = id();
    setEntryId(next);
    focusControl(nameId(next));
  }

  function addRecipe(recipe: RecipeSummary) {
    if (rowsDisabled) return;
    setPasteError("");
    void writeItem(
      { id: id(), recipeId: recipe.id, scale: 1 },
      "Recette ajoutée.",
      resetEntry,
    );
  }

  function pasteList(text: string) {
    if (rowsDisabled) return;
    setPasteError("");
    try {
      const items = parseGroceryPaste(text, ingredients);
      if (!items.length) {
        setPasteError("Collez au moins un ingrédient ou un titre de recette.");
        return;
      }
      void finish(
        (version) =>
          request<GroceryList>("grocery-list", "POST", { version, items }),
        items.length === 1
          ? "Article ajouté."
          : `${items.length} articles ajoutés.`,
        () => {
          setPasteDraft(undefined);
          resetEntry();
        },
      );
    } catch (error) {
      setPasteError(errorMessage(error));
    }
  }

  function changeState() {
    if (!list || rowsDisabled || pending.current) return;
    const state = ready ? "EDIT" : "READY";
    setPasteError("");
    setFinishConflict(false);
    void finish(
      (version) =>
        request<GroceryList>("grocery-list/state", "PUT", { version, state }),
      state === "READY"
        ? "Liste prête pour les achats."
        : "Vous pouvez modifier la liste.",
      () => focusControl(modeId),
    );
  }

  function renderCheck(line: GroceryShoppingLine) {
    const { key, label, unit, toBuy, conversionTarget } = line;
    const control = checkId(key);
    const amount =
      line.amount === null || unit === null
        ? ""
        : `${displayNumber(line.amount)} ${unitLabel(unit, line.amount)}`;
    const expected = conversionTarget
      ? shopping?.ingredients.find(({ id }) => id === line.ingredientId)
      : undefined;
    return (
      <li key={key} data-shopping-key={key}>
        <label className="grocery-check">
          <input
            id={control}
            type="checkbox"
            checked={!!localShopping?.checks[key]}
            disabled={shoppingControlsDisabled}
            onChange={(event) => changeCheck(key, event.target.checked)}
          />
          <span className="grocery-check-name">{label}</span>
          {amount && (
            <span className="grocery-check-amount">
              {toBuy === null || toBuy === line.amount || !unit ? (
                amount
              ) : (
                <>
                  <span className="sr-only">Quantité requise </span>
                  <s>{amount}</s>{" "}
                  <strong>
                    {toBuy === 0 ? (
                      <>
                        Déjà en stock
                        <span className="sr-only">. Rien à acheter.</span>
                      </>
                    ) : (
                      `${displayNumber(toBuy)} ${unitLabel(unit, toBuy)} à acheter`
                    )}
                  </strong>
                </>
              )}
              {line.toTaste && (
                <span className="grocery-taste-note"> + au goût</span>
              )}
            </span>
          )}
        </label>
        {shopping && expected && conversionTarget && unit && (
          <div className="grocery-check-conversion">
            <QuantityDetails
              compact
              disabled={rowsDisabled}
              ingredientId={expected.id}
              quantity={{ amount: line.amount, unit }}
              targetUnit={conversionTarget}
              kitchen={{
                ingredients: [editorIngredient(expected)],
                preferences: shopping.settings.preferences,
              }}
              onSaveIngredient={async (next) => {
                await saveIngredient(next, expected);
                await finish(
                  () => request<GroceryList>("grocery-list"),
                  "Conversion enregistrée.",
                  (_, plan) => {
                    const merged = plan?.lines.find(
                      (item) =>
                        item.ingredientId === expected.id &&
                        item.amount !== null,
                    );
                    focusControl(merged ? checkId(merged.key) : modeId);
                  },
                );
              }}
            />
          </div>
        )}
      </li>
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
          className="ghost-button"
          disabled={busy}
          onClick={() =>
            void finish(
              () => request<GroceryList>("grocery-list"),
              "Dernière version chargée.",
              () => {
                setQuantityItem(undefined);
                setNoteDraft(undefined);
                setPasteDraft(undefined);
                focusControl(editingNote ? noteId : modeId);
              },
            )
          }
        >
          Charger la dernière version
        </button>
      ) : (
        <button
          type="button"
          className="ghost-button"
          disabled={busy}
          onClick={failure.retry}
        >
          Réessayer
        </button>
      )}
      {!editingNote && !quantityItem && !pasting && (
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

  function rowActions(item: GroceryItem, index: number) {
    const label = "recipeId" in item ? item.recipe.title : item.label;
    return (
      <div className="cookbook-row-actions">
        <button
          type="button"
          className="cookbook-remove-row"
          aria-label={"Retirer " + label}
          title="Retirer de la liste"
          disabled={rowsDisabled}
          onClick={() => {
            const next = list?.items[index + 1];
            void finish(
              (version) =>
                request<GroceryList>("grocery-list/" + item.id, "DELETE", {
                  version,
                }),
              "Article retiré.",
              () => focusControl(next ? quantityId(next.id) : nameId(entryId)),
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
    );
  }

  function renderArticle(item: GroceryArticle, index: number, adding: boolean) {
    const reviewId = item.source ? "grocery-review-" + item.id : undefined;
    const commitName = (label: string, ingredient?: Ingredient) => {
      const ingredientId = ingredient?.id ?? null;
      if (
        rowsDisabled ||
        (!item.source &&
          label === item.label &&
          ingredientId === item.ingredientId)
      )
        return;
      const unit =
        ingredient && item.amount === null && item.unit === "piece"
          ? ingredient.defaultUnit
          : item.unit;
      void writeItem(
        { ...item, label, ingredientId, unit, source: undefined },
        adding ? "Article ajouté." : "Article enregistré.",
        () => {
          if (adding) resetEntry();
          else focusControl(nameId(item.id));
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
            descriptionId={reviewId}
            onSelect={(ingredient) => commitName(ingredient.name, ingredient)}
            onCreate={saveIngredient}
            onFreeText={{
              action: adding ? "Ajouter" : "Utiliser",
              save: commitName,
              allowUnchanged: !!item.source,
            }}
            onPasteList={adding ? pasteList : undefined}
            recipePicker={
              adding ? { search: searchRecipes, select: addRecipe } : undefined
            }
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
              onClick={() =>
                setQuantityItem({
                  control: quantityId(item.id),
                  title: "Quantité · " + item.label,
                  amount: item.amount,
                  unit: item.unit,
                  optional: true,
                  save: (value) => ({ ...item, ...value }),
                })
              }
            >
              {quantityLabel(item)}
            </button>
            {rowActions(item, index)}
          </>
        )}
        {item.source && (
          <p id={reviewId} className="grocery-review">
            À vérifier · {item.source}
          </p>
        )}
      </li>
    );
  }

  function renderRecipe(item: GroceryRecipe, index: number) {
    const { id, recipeId, recipe, scale } = item;
    const expanded = expandedRecipes.includes(id);
    const portions = recipe.portions * scale;
    const portionLabel =
      displayNumber(portions) + (portions > 1 ? " portions" : " portion");
    const ingredientsId = "grocery-ingredients-" + id;
    function scaledItem(scaling: Scaling): GroceryItemInput | string {
      const result = resolveSession(
        {
          ...recipe,
          id: recipeId,
          status: "ready",
          ingredients: recipe.ingredients.map((line) => ({
            ...line,
            unit: line.unit ?? "piece",
          })),
        },
        { recipeId, inputDraft: null, scaling },
        measures,
        ingredients,
      );
      if ("factor" in result) return { id, recipeId, scale: result.factor };
      return calculationMessage(result.error);
    }
    return (
      <li
        key={id}
        data-row-id={id}
        data-recipe-row="true"
        data-drop-target={dropTarget === id}
      >
        <span className="cookbook-row-number" aria-hidden="true">
          {index + 1}
        </span>
        <button
          id={recipeToggleId(id)}
          type="button"
          className="grocery-recipe-toggle"
          aria-expanded={expanded}
          aria-controls={ingredientsId}
          onClick={() =>
            setExpandedRecipes((open) =>
              expanded ? open.filter((row) => row !== id) : [...open, id],
            )
          }
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="m6 3 5 5-5 5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
          <span>{recipe.title}</span>
        </button>
        <button
          type="button"
          id={quantityId(id)}
          className="cookbook-quantity"
          aria-label={`Portions · ${recipe.title} · ${portionLabel}`}
          aria-haspopup="dialog"
          disabled={rowsDisabled}
          onClick={() =>
            setQuantityItem({
              control: quantityId(id),
              title: "Portions · " + recipe.title,
              amount: portions,
              save: ({ amount }) =>
                scaledItem({ method: "portions", portions: amount! }),
            })
          }
        >
          {portionLabel}
        </button>
        {rowActions(item, index)}
        <ul
          className="grocery-recipe-ingredients"
          id={ingredientsId}
          hidden={!expanded}
        >
          {expanded &&
            recipe.ingredients.map((line) => {
              const quantity =
                line.kind === "amount"
                  ? { amount: line.amount * scale, unit: line.unit }
                  : undefined;
              const label = quantity
                ? displayNumber(quantity.amount) +
                  " " +
                  unitLabel(quantity.unit, quantity.amount)
                : "Au goût";
              const control = quantityId(id + "-" + line.id);
              return (
                <li key={line.id} data-line-id={line.id}>
                  <span>{line.name}</span>
                  {quantity ? (
                    <button
                      type="button"
                      className="cookbook-quantity"
                      id={control}
                      aria-label={`Quantité · ${line.name} · ${label}`}
                      aria-haspopup="dialog"
                      disabled={rowsDisabled}
                      onClick={() =>
                        setQuantityItem({
                          control,
                          title: "Quantité · " + line.name,
                          ...quantity,
                          save: (target) =>
                            scaledItem({
                              method: "ingredient",
                              ingredientId: line.ingredientId,
                              target,
                            }),
                        })
                      }
                    >
                      {label}
                    </button>
                  ) : (
                    <span className="cookbook-qualitative">{label}</span>
                  )}
                </li>
              );
            })}
        </ul>
      </li>
    );
  }

  return (
    <section aria-labelledby="grocery-heading">
      <div className="cookbook-heading cookbook-page-heading grocery-heading">
        <h1 id="grocery-heading">Épicerie</h1>
        {list && (
          <div className="grocery-heading-actions">
            {!ready && (
              <button
                type="button"
                id={pasteId}
                className="dotted-button"
                aria-haspopup="dialog"
                disabled={rowsDisabled}
                onClick={() => {
                  setPasteError("");
                  setPasteDraft("");
                }}
              >
                Coller du texte
              </button>
            )}
            <button
              type="button"
              id={modeId}
              className="text-button"
              disabled={rowsDisabled}
              onClick={changeState}
            >
              {ready ? "Modifier la liste" : "Liste prête"}
            </button>
          </div>
        )}
      </div>
      {ready && list.note && <p className="grocery-note-text">{list.note}</p>}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <ErrorNotice
        message={loadError}
        onRetry={() => refresh(!refreshRequired)}
      />
      {finishConflict && !loading && !loadError && (
        <p className="notice warning" role="status">
          La liste a changé sur un autre appareil. La dernière version est
          affichée.
        </p>
      )}
      {!list && !loadError && (
        <Loader label="Chargement de votre liste d’épicerie" />
      )}
      {list && (
        <>
          <ol
            className="cookbook-editor-list grocery-items"
            data-ready={ready}
            aria-label="Articles d’épicerie"
            aria-busy={busy}
          >
            {ready
              ? mainLines.map(renderCheck)
              : list.items.map((item, index) =>
                  "recipeId" in item
                    ? renderRecipe(item, index)
                    : renderArticle(item, index, false),
                )}
            {!ready &&
              renderArticle(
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
          {tasteLines.length > 0 && (
            <details className="grocery-taste">
              <summary id={tasteId} className="text-button">
                Au goût ({tasteLines.length})
              </summary>
              <ol
                className="cookbook-editor-list grocery-items"
                data-ready="true"
                aria-labelledby={tasteId}
                aria-busy={busy}
              >
                {tasteLines.map(renderCheck)}
              </ol>
            </details>
          )}
          {ready && !list.items.length && <p>Votre liste est vide.</p>}
          {!pasting && <ErrorText>{pasteError}</ErrorText>}
          {!editingNote && !quantityItem && !pasting && feedback}
          {!ready && (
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
                  rows={1}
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
          )}
          {ready && localShopping && (
            <RecipeActions
              className="grocery-footer"
              onHeightChange={onFooterHeightChange}
            >
              <span className="grocery-footer-status">
                <strong>Liste prête pour les achats</strong>
                <small role="status">{progress}</small>
              </span>
              <div className="actions">
                <button
                  type="button"
                  className="text-button grocery-deductions"
                  aria-pressed={subtractPantry}
                  disabled={shoppingControlsDisabled}
                  onClick={changeDeductions}
                >
                  <span className="grocery-deductions-track" aria-hidden="true">
                    <span className="grocery-deductions-thumb" />
                  </span>
                  Déduire les provisions
                </button>
                <button
                  type="button"
                  id={finishId}
                  className="filled-button grocery-finish"
                  aria-haspopup="dialog"
                  disabled={rowsDisabled}
                  onClick={() => {
                    if (!list.shoppingRunId) return;
                    setFinishConflict(false);
                    setFinishTarget({
                      version: list.version,
                      shoppingRunId: list.shoppingRunId,
                    });
                  }}
                >
                  Terminer les achats
                </button>
              </div>
            </RecipeActions>
          )}
        </>
      )}
      {finishTarget && (
        <Modal
          title="Terminer les achats ?"
          className="cookbook-dialog"
          onClose={closeFinish}
        >
          <p>
            Les cases seront décochées. Votre liste et votre note seront
            conservées pour la prochaine fois.
          </p>
          <ErrorText>{finishError}</ErrorText>
          <div className="actions" aria-busy={busy}>
            <button
              type="button"
              className="ghost-button"
              disabled={busy}
              data-autofocus
              onClick={closeFinish}
            >
              Annuler
            </button>
            <button
              type="button"
              className="filled-button"
              disabled={busy}
              onClick={() => void finishShopping()}
            >
              {finishError ? "Réessayer" : "Terminer les achats"}
            </button>
          </div>
        </Modal>
      )}
      {pasting && (
        <Modal
          title="Coller du texte"
          className="cookbook-dialog"
          onClose={closePaste}
        >
          <form
            className="form-stack"
            aria-busy={busy}
            onSubmit={(event) => {
              event.preventDefault();
              pasteList(pasteDraft);
            }}
          >
            <label>
              Un ingrédient ou un titre de recette par ligne
              <textarea
                data-autofocus
                rows={7}
                placeholder={"250 ml de lait\nCrêpes du dimanche"}
                value={pasteDraft}
                readOnly={busy || !!failure}
                onChange={(event) => {
                  setPasteDraft(event.target.value);
                  setPasteError("");
                }}
              />
            </label>
            <ErrorText>{pasteError}</ErrorText>
            {feedback}
            <div className="actions">
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={closePaste}
              >
                Annuler
              </button>
              <button
                type="submit"
                className="filled-button"
                disabled={rowsDisabled || !pasteDraft.trim()}
              >
                Ajouter à la liste
              </button>
            </div>
          </form>
        </Modal>
      )}
      {quantityItem && (
        <GroceryQuantity
          edit={quantityItem}
          busy={busy}
          failed={!!failure}
          onClose={closeQuantity}
          onSave={(item) =>
            void writeItem(item, "Quantité enregistrée.", () => {
              setQuantityItem(undefined);
              focusControl(quantityItem.control);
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
  edit,
  busy,
  failed,
  onClose,
  onSave,
  children,
}: {
  edit: QuantityEdit;
  busy: boolean;
  failed: boolean;
  onClose: () => void;
  onSave: (item: GroceryItemInput) => void;
  children: ReactNode;
}) {
  const [value, setValue] = useState(
    edit.amount === null ? "" : String(edit.amount).replace(".", ","),
  );
  const [unit, setUnit] = useState(edit.unit ?? "piece");
  const amount = parseAmount(value);
  const unchanged = amount === edit.amount && unit === (edit.unit ?? "piece");
  const invalid = amount === null && (!edit.optional || !!value.trim());
  const result =
    !invalid && !unchanged ? edit.save({ amount, unit }) : undefined;
  const blocked = busy || failed || invalid || typeof result === "string";
  function save() {
    if (blocked) return;
    if (unchanged) onClose();
    else if (result && typeof result !== "string") onSave(result);
  }
  return (
    <Modal
      title={edit.title}
      className="cookbook-dialog cookbook-quantity-dialog"
      onClose={onClose}
      dismissBackdrop
    >
      {edit.unit ? (
        <QuantityControls
          value={value}
          unit={unit}
          onAmount={setValue}
          onUnit={setUnit}
          onClear={() => setValue("")}
          onEnter={save}
          clearLabel={edit.optional ? "Effacer la quantité" : undefined}
          cleared={!value.trim()}
          disabled={busy || failed}
        />
      ) : (
        <label>
          Nombre de portions
          <input
            data-autofocus
            inputMode="decimal"
            aria-invalid={invalid}
            value={value}
            disabled={busy || failed}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") save();
            }}
          />
          {invalid && (
            <ErrorText>Entrez un nombre de portions positif.</ErrorText>
          )}
        </label>
      )}
      {typeof result === "string" && <ErrorText>{result}</ErrorText>}
      {children}
      <div className="actions">
        <button
          type="button"
          className="ghost-button"
          disabled={busy}
          onClick={onClose}
        >
          Annuler
        </button>
        <button
          type="button"
          className="filled-button"
          disabled={blocked}
          onClick={save}
        >
          Terminé
        </button>
      </div>
    </Modal>
  );
}
