import { useState } from "react";
import { errorMessage } from "../messages";
import {
  type Ingredient,
  type BaseUnit,
  id,
  label,
  parseAmount,
  unitLabel,
} from "../domain/model";
import { ingredientErrors, matches } from "../domain/ingredients";
import { Modal, ErrorText } from "./common";
export function IngredientEditor({
  initial,
  name = "",
  onSave,
  onCancel,
}: {
  initial?: Ingredient;
  name?: string;
  onSave: (ingredient: Ingredient) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial?.name || name);
  const [unit, setUnit] = useState<BaseUnit>(initial?.defaultUnit ?? "g");
  const [pack, setPack] = useState(
    initial?.packageAmount == null ? "" : String(initial.packageAmount),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function save() {
    const next: Ingredient = {
      ...(initial || { id: id(), conversionRates: [] }),
      name: value,
      defaultUnit: unit,
      packageAmount: pack.trim() ? (parseAmount(pack) ?? -1) : null,
    };
    const errors = ingredientErrors(next);
    setErrors(errors);
    if (Object.keys(errors).length) return;
    setBusy(true);
    try {
      await onSave(next);
    } catch (error) {
      setErrors({ save: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="form-stack">
      <label>
        Nom
        <input
          data-autofocus
          value={value}
          maxLength={250}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={!!errors.name}
        />
      </label>
      <ErrorText>{errors.name}</ErrorText>
      <label>
        Unité par défaut
        <select
          value={unit}
          onChange={(e) => {
            if (e.target.value !== unit) setPack("");
            setUnit(e.target.value as BaseUnit);
          }}
          aria-invalid={!!errors.defaultUnit}
        >
          <option value="g">g</option>
          <option value="ml">ml</option>
          <option value="piece">unité</option>
        </select>
      </label>
      <ErrorText>{errors.defaultUnit}</ErrorText>
      <label>
        Quantité dans un emballage habituel
        <input
          type="text"
          inputMode="decimal"
          value={pack}
          maxLength={250}
          placeholder="Facultatif"
          onChange={(e) => setPack(e.target.value)}
          aria-invalid={!!errors.packageAmount}
        />
        <small className="muted">
          Quantité utilisable dans un emballage
          {" en " + unitLabel(unit)}.
        </small>
      </label>
      <ErrorText>{errors.packageAmount}</ErrorText>
      <ErrorText>{errors.save}</ErrorText>
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Retour
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy
            ? "Enregistrement…"
            : initial
              ? "Enregistrer l’ingrédient"
              : "Créer l’ingrédient"}
        </button>
      </div>
    </div>
  );
}
export function IngredientPicker({
  buttonId,
  ingredients,
  value,
  onChange,
  onCreate,
  index,
}: {
  buttonId?: string;
  ingredients: Ingredient[];
  value: string;
  onChange: (id: string, created?: Ingredient) => void;
  onCreate: (ingredient: Ingredient) => Promise<void>;
  index: number;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [create, setCreate] = useState(false),
    [candidate, setCandidate] = useState<Ingredient | null>(null);
  const selected = ingredients.find((i) => i.id === value);
  const suggestions = query.trim()
    ? matches(query, ingredients)
    : ingredients.map((ingredient) => ({ ingredient, score: 1, exact: true }));
  const close = () => {
    setOpen(false);
    setCreate(false);
    setCandidate(null);
  };
  return (
    <div>
      <span className="field-label">Ingrédient {index + 1}</span>
      <button
        id={buttonId}
        type="button"
        className={`ingredient-choice ${selected ? "chosen" : ""}`}
        onClick={() => {
          setQuery("");
          setOpen(true);
        }}
        aria-label={`Choisir l’ingrédient ${index + 1}`}
      >
        {selected ? label(selected) : "Choisir ou créer un ingrédient"}
        <span aria-hidden="true">⌕</span>
      </button>
      {open && (
        <Modal
          title={create ? "Nouvel ingrédient" : "Choisir un ingrédient"}
          onClose={close}
        >
          {create ? (
            <IngredientEditor
              name={query}
              onCancel={() => setCreate(false)}
              onSave={async (i) => {
                await onCreate(i);
                onChange(i.id, i);
                close();
              }}
            />
          ) : (
            <div className="form-stack">
              <label>
                Rechercher un ingrédient par son nom
                <input
                  autoFocus
                  data-autofocus
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setCandidate(null);
                  }}
                  placeholder="Ex. : cheddar"
                />
              </label>
              <div className="match-list">
                {suggestions.map(({ ingredient, exact }) => (
                  <button
                    type="button"
                    className="match"
                    key={ingredient.id}
                    onClick={() => {
                      if (exact) {
                        onChange(ingredient.id);
                        close();
                      } else setCandidate(ingredient);
                    }}
                  >
                    <strong>{label(ingredient)}</strong>
                    <small>
                      {exact
                        ? "Nom correspondant · choisir cet ingrédient"
                        : "Nom similaire · vérifier avant de choisir"}
                    </small>
                  </button>
                ))}
              </div>
              {candidate && (
                <div className="notice">
                  <p>
                    Utiliser <strong>{label(candidate)}</strong> pour « {query}{" "}
                    »? Des noms similaires ne désignent pas toujours le même
                    aliment.
                  </p>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      onChange(candidate.id);
                      close();
                    }}
                  >
                    Utiliser {candidate.name}
                  </button>
                </div>
              )}
              {!suggestions.length && (
                <p className="muted">
                  Aucun ingrédient correspondant pour le moment.
                </p>
              )}
              <button
                type="button"
                className="secondary"
                onClick={() => setCreate(true)}
              >
                + Créer un ingrédient{query ? ` : ${query}` : ""}
              </button>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
