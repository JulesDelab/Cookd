import { useState } from "react";
import { parsePreparationText } from "../domain/pastedPreparation";
import { errorMessage } from "../messages";
import { ErrorText, Modal } from "./common";

export function PastedPreparation({
  onApply,
  onClose,
}: {
  onApply: (preview: string) => void;
  onClose: () => void;
}) {
  const [input, setInput] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const reviewing = preview !== null;
  const count = (preview || "")
    .split(/\r\n?|\n/)
    .filter((line) => line.trim()).length;

  function generatePreview() {
    try {
      setPreview(parsePreparationText(input).join("\n"));
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <Modal
      title={reviewing ? "Vérifier les étapes" : "Coller des étapes"}
      onClose={onClose}
    >
      <div className="form-stack">
        <p id="paste-preparation-help" className="small muted">
          {reviewing
            ? "Chaque ligne deviendra une étape. Modifiez le texte ou ajoutez et retirez des sauts de ligne pour ajuster les étapes."
            : "Collez vos instructions, en texte simple ou en Markdown. Les titres reconnus seront retirés et les phrases séparées. Le texte reste dans ce navigateur."}
        </p>
        <label>
          {reviewing ? "Une ligne par étape" : "Texte de préparation"}
          <textarea
            key={reviewing ? "preview" : "input"}
            rows={12}
            data-autofocus
            value={reviewing ? preview : input}
            aria-invalid={!!error}
            aria-describedby="paste-preparation-help paste-preparation-error"
            onChange={(e) => {
              if (reviewing) setPreview(e.target.value);
              else setInput(e.target.value);
              setError("");
            }}
          />
        </label>
        {reviewing && (
          <p role="status">
            {count} {count === 1 ? "étape" : "étapes"} à ajouter
          </p>
        )}
        <div id="paste-preparation-error">
          <ErrorText>{error}</ErrorText>
        </div>
      </div>
      <div className="actions">
        <button type="button" className="secondary" onClick={onClose}>
          Annuler
        </button>
        {reviewing ? (
          <>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setPreview(null);
                setError("");
              }}
            >
              Modifier le texte
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                try {
                  onApply(preview);
                } catch (e) {
                  setError(errorMessage(e));
                }
              }}
            >
              {count === 1
                ? "Ajouter l’étape"
                : count
                  ? `Ajouter les ${count} étapes`
                  : "Ajouter les étapes"}
            </button>
          </>
        ) : (
          <button type="button" className="primary" onClick={generatePreview}>
            Prévisualiser les étapes
          </button>
        )}
      </div>
    </Modal>
  );
}
