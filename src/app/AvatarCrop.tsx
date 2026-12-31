import { useEffect, useRef, useState, type PointerEvent } from "react";
import { errorMessage } from "../messages";
import { ErrorText, Loader, Modal } from "../ui/common";
import {
  avatarFrame,
  decodeAvatar,
  prepareAvatar,
  type AvatarFraming,
} from "./prepareAvatar";

const initialFrame: AvatarFraming = { x: 0.5, y: 0.5, zoom: 1 };

function CropPreview({
  image,
  framing,
  onFrame,
  disabled,
}: {
  image: ImageBitmap;
  framing: AvatarFraming;
  onFrame: (framing: AvatarFraming) => void;
  disabled: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scale = Math.min(1, 480 / image.width, 300 / image.height);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const { left, top, size } = avatarFrame(image, framing);
  const horizontalTravel = image.width - size;
  const verticalTravel = image.height - size;

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, width, height);
  }, [image, width, height]);

  function placeFrame(event: PointerEvent<HTMLDivElement>) {
    if (disabled) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * image.width;
    const y = ((event.clientY - bounds.top) / bounds.height) * image.height;
    onFrame({
      ...framing,
      x: horizontalTravel
        ? Math.min(1, Math.max(0, (x - size / 2) / horizontalTravel))
        : framing.x,
      y: verticalTravel
        ? Math.min(1, Math.max(0, (y - size / 2) / verticalTravel))
        : framing.y,
    });
  }

  return (
    <>
      <p className="field-hint">
        Déplacez le cadre sur la photo ou ajustez sa position avec les curseurs.
      </p>
      <div
        className="avatar-crop-image"
        aria-hidden="true"
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          placeFrame(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            placeFrame(event);
        }}
      >
        <canvas ref={canvas} width={width} height={height} />
        <span
          className="avatar-crop-frame"
          style={{
            left: (left / image.width) * 100 + "%",
            top: (top / image.height) * 100 + "%",
            width: (size / image.width) * 100 + "%",
            height: (size / image.height) * 100 + "%",
          }}
        />
      </div>
      <div className="avatar-crop-controls">
        <label>
          Zoom
          <input
            type="range"
            min={100}
            max={300}
            value={framing.zoom * 100}
            disabled={disabled}
            onChange={(event) =>
              onFrame({
                ...framing,
                zoom: event.currentTarget.valueAsNumber / 100,
              })
            }
          />
        </label>
        {horizontalTravel > 0 && (
          <label>
            Position horizontale
            <input
              type="range"
              value={Math.round(framing.x * 100)}
              disabled={disabled}
              onChange={(event) =>
                onFrame({
                  ...framing,
                  x: event.currentTarget.valueAsNumber / 100,
                })
              }
            />
          </label>
        )}
        {verticalTravel > 0 && (
          <label>
            Position verticale
            <input
              type="range"
              value={Math.round(framing.y * 100)}
              disabled={disabled}
              onChange={(event) =>
                onFrame({
                  ...framing,
                  y: event.currentTarget.valueAsNumber / 100,
                })
              }
            />
          </label>
        )}
      </div>
    </>
  );
}

export function AvatarCrop({
  file,
  onClose,
  onSave,
}: {
  file: File;
  onClose: () => void;
  onSave: (photo: Blob) => Promise<void>;
}) {
  const [image, setImage] = useState<ImageBitmap>();
  const [framing, setFraming] = useState(initialFrame);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let decoded: ImageBitmap | undefined;
    void decodeAvatar(file, controller.signal)
      .then((bitmap) => {
        if (controller.signal.aborted) {
          bitmap.close();
          return;
        }
        decoded = bitmap;
        setImage(bitmap);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      });
    return () => {
      controller.abort();
      decoded?.close();
    };
  }, [file]);

  async function save() {
    if (!image || saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave(await prepareAvatar(image, framing));
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Cadrer la photo"
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <div className="form-stack">
        {image ? (
          <CropPreview
            image={image}
            framing={framing}
            onFrame={setFraming}
            disabled={saving}
          />
        ) : !error ? (
          <Loader label="Ouverture de la photo" />
        ) : null}
        <ErrorText>{error}</ErrorText>
        <div className="actions">
          {image && (
            <button
              type="button"
              className="filled-button"
              onClick={() => void save()}
              disabled={saving}
            >
              {saving ? "Enregistrement…" : "Enregistrer la photo"}
            </button>
          )}
          <button
            type="button"
            className="ghost-button"
            onClick={onClose}
            disabled={saving}
          >
            Annuler
          </button>
        </div>
      </div>
    </Modal>
  );
}
