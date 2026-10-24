import { useState } from "react";
import { errorMessage } from "../messages";
import {
  type Ingredient,
  type Form,
  type BaseUnit,
  type PackageDefinition,
  id,
  label,
  parseAmount,
} from "../domain/model";
import { ingredientErrors, matches } from "../domain/ingredients";
import { samePackageDefinition } from "../domain/units";
import { Modal, ErrorText } from "./common";
export function IngredientEditor({
  existing,
  initial,
  name = "",
  onSave,
  onCancel,
}: {
  existing: Ingredient[];
  initial?: Ingredient;
  name?: string;
  onSave: (i: Ingredient) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial?.name || name),
    [aliases, setAliases] = useState(initial?.aliases.join(", ") || ""),
    [form, setForm] = useState<Form>(initial?.form || "as named"),
    [piece, setPiece] = useState(initial?.pieceWeightG?.toString() || ""),
    [pack, setPack] = useState(
      initial?.purchasePackage?.usableContent?.amount.toString() || "",
    ),
    [packLabel, setPackLabel] = useState(initial?.purchasePackage?.label || ""),
    [net, setNet] = useState(
      initial?.purchasePackage?.netContent?.amount.toString() || "",
    ),
    [netUnit, setNetUnit] = useState<"g" | "ml">(
      initial?.purchasePackage?.netContent?.unit || "g",
    ),
    [basis, setBasis] = useState<PackageDefinition["basis"]>(
      initial?.purchasePackage?.basis || "usable",
    ),
    [packUnit, setPackUnit] = useState<BaseUnit>(
      initial?.purchasePackage?.usableContent?.unit || "g",
    ),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [separate, setSeparate] = useState(false),
    [busy, setBusy] = useState(false);
  const likely = matches(
    value,
    existing.filter((i) => i.id !== initial?.id),
    form,
  );
  async function save() {
    const next: Ingredient = {
      id: initial?.id || id(),
      name: value,
      aliases: aliases
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
      form,
      pieceWeightG: piece ? (parseAmount(piece) ?? -1) : null,
      purchasePackage:
        packLabel || pack || net
          ? {
              id: initial?.purchasePackage?.id || id(),
              label: packLabel,
              usableContent: pack
                ? { amount: parseAmount(pack) ?? -1, unit: packUnit }
                : null,
              netContent: net
                ? { amount: parseAmount(net) ?? -1, unit: netUnit }
                : null,
              basis,
            }
          : null,
    };
    if (
      next.purchasePackage &&
      initial?.purchasePackage &&
      !samePackageDefinition(next.purchasePackage, initial.purchasePackage)
    )
      next.purchasePackage.id = id();
    const e = ingredientErrors(next, existing);
    if (likely.length && !separate && !initial)
      e.similar =
        "Confirmez qu’il s’agit d’un ingrédient distinct, ou choisissez un ingrédient existant.";
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await onSave(next);
    } catch (e) {
      setErrors({ save: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="form-stack">
      <p className="muted">
        Les autres noms désignent le même ingrédient. Les aliments similaires et
        les substituts restent distincts.
      </p>
      <label>
        Nom de l’ingrédient
        <input
          autoFocus
          data-autofocus
          value={value}
          maxLength={250}
          onChange={(e) => {
            setValue(e.target.value);
            setSeparate(false);
          }}
        />
      </label>
      <ErrorText>{errors.name}</ErrorText>
      <label>
        Forme
        <select
          value={form}
          disabled={!!initial}
          onChange={(e) => {
            setForm(e.target.value as Form);
            setSeparate(false);
          }}
        >
          <option value="as named">Non précisée</option>
          <option value="raw">Crue</option>
          <option value="cooked">Cuite</option>
          <option value="dried">Séchée</option>
        </select>
        {initial && (
          <span className="small muted">
            Pour une autre forme, créez un ingrédient distinct afin de conserver
            le sens des quantités existantes.
          </span>
        )}
      </label>
      <label>
        Autres noms{" "}
        <span className="optional">facultatifs, séparés par des virgules</span>
        <input
          value={aliases}
          maxLength={1000}
          placeholder="Ex. : fromage cheddar"
          onChange={(e) => setAliases(e.target.value)}
        />
      </label>
      <ErrorText>{errors.aliases}</ErrorText>
      {likely.length > 0 && !initial && (
        <div className="notice">
          <strong>Des ingrédients similaires existent déjà</strong>
          <p>{likely.map((m) => label(m.ingredient)).join(", ")}</p>
          <label className="check-label">
            <input
              type="checkbox"
              checked={separate}
              onChange={(e) => setSeparate(e.target.checked)}
            />
            Conserver cet ingrédient comme ingrédient distinct
          </label>
        </div>
      )}
      <ErrorText>{errors.similar}</ErrorText>
      <details>
        <summary>
          Poids par unité et format d’achat{" "}
          <span className="optional">facultatif</span>
        </summary>
        <p className="muted">
          Indiquez seulement les valeurs que vous connaissez. Les nouvelles
          quantités pourront utiliser ces définitions. Les conversions déjà
          enregistrées restent inchangées.
        </p>
        <label>
          Poids d’une unité (g)
          <input
            type="text"
            inputMode="decimal"
            min="0"
            step="any"
            value={piece}
            onChange={(e) => setPiece(e.target.value)}
          />
        </label>
        <ErrorText>{errors.pieceWeight}</ErrorText>
        <label>
          Nom du format
          <input
            value={packLabel}
            maxLength={250}
            placeholder="Ex. : Sac, Conserve"
            onChange={(e) => setPackLabel(e.target.value)}
          />
        </label>
        <div className="two-fields">
          <label>
            Contenu utilisable pour les recettes
            <input
              type="text"
              inputMode="decimal"
              min="0"
              step="any"
              value={pack}
              onChange={(e) => setPack(e.target.value)}
            />
          </label>
          <label>
            Unité de l’emballage
            <select
              value={packUnit}
              onChange={(e) => setPackUnit(e.target.value as BaseUnit)}
            >
              <option value="g">g</option>
              <option value="ml">ml</option>
              <option value="piece">unité</option>
            </select>
          </label>
        </div>
        <label>
          Base de la quantité
          <select
            value={basis}
            onChange={(e) =>
              setBasis(e.target.value as PackageDefinition["basis"])
            }
          >
            <option value="usable">Contenu utilisable</option>
            <option value="drained">Poids égoutté</option>
            <option value="net">Contenu net utilisé dans la recette</option>
            <option value="unspecified">Base non précisée</option>
          </select>
        </label>
        <div className="two-fields">
          <label>
            Poids ou volume net (facultatif)
            <input
              type="text"
              inputMode="decimal"
              value={net}
              onChange={(e) => setNet(e.target.value)}
              placeholder="Inconnu"
            />
          </label>
          <label>
            Unité du contenu net
            <select
              value={netUnit}
              onChange={(e) => setNetUnit(e.target.value as "g" | "ml")}
            >
              <option value="g">g</option>
              <option value="ml">ml</option>
            </select>
          </label>
        </div>
        <p className="small muted">
          Le contenu net ne remplace jamais automatiquement le contenu
          utilisable ou le poids égoutté. Pour retirer le format préféré, videz
          son nom et ses quantités.
        </p>
        <ErrorText>{errors.purchasePackage}</ErrorText>
      </details>
      {initial && (
        <p className="notice">
          Le nom est partagé entre les recettes. Le nouveau format sert aux
          suggestions d’achat et aux nouvelles saisies; les anciennes quantités
          conservent leur définition.
        </p>
      )}
      <ErrorText>{errors.save}</ErrorText>
      <div className="actions">
        <button className="secondary" type="button" onClick={onCancel}>
          Retour
        </button>
        <button
          className="primary"
          type="button"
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
              existing={ingredients}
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
                Rechercher un ingrédient par ses noms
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
                      {ingredient.aliases.length
                        ? ` · ${ingredient.aliases.join(", ")}`
                        : ""}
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
