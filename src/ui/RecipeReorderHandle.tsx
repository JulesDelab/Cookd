import { useRef } from "react";

export function RecipeReorderHandle({
  rowId,
  index,
  length,
  noun,
  disabled,
  onMove,
  onPreview,
}: {
  rowId: string;
  index: number;
  length: number;
  noun: string;
  disabled?: boolean;
  onMove: (to: number) => void | Promise<void>;
  onPreview: (id?: string) => void;
}) {
  const pointer = useRef<
    { id: number; start: number; moved: boolean; to: number } | undefined
  >(undefined);
  const button = useRef<HTMLButtonElement>(null);

  async function moveTo(to: number) {
    if (disabled || to < 0 || to >= length || to === index) return;
    await onMove(to);
    requestAnimationFrame(() => button.current?.focus());
  }

  function finishDrag(pointerId: number, commit = false) {
    const drag = pointer.current;
    if (!drag || drag.id !== pointerId) return;
    pointer.current = undefined;
    if (!drag.moved) return;
    if (commit) void moveTo(drag.to);
    onPreview();
  }

  return (
    <button
      ref={button}
      type="button"
      className="cookbook-handle"
      disabled={disabled}
      aria-label={`Déplacer ${noun} ${index + 1}`}
      aria-keyshortcuts="ArrowUp ArrowDown"
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        void moveTo(index + (event.key === "ArrowUp" ? -1 : 1));
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        pointer.current = {
          id: event.pointerId,
          start: event.clientY,
          moved: false,
          to: index,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const drag = pointer.current;
        if (!drag || drag.id !== event.pointerId) return;
        if (!drag.moved && Math.abs(event.clientY - drag.start) < 5) return;
        drag.moved = true;
        const rows = Array.from(
          event.currentTarget
            .closest("ol")
            ?.querySelectorAll<HTMLElement>(":scope > [data-row-id]") ?? [],
        );
        const other = rows.filter((row) => row.dataset.rowId !== rowId);
        const match = other.findIndex((row) => {
          const rect = row.getBoundingClientRect();
          return event.clientY < rect.top + rect.height / 2;
        });
        drag.to = match < 0 ? other.length : match;
        onPreview(rows[drag.to]?.dataset.rowId);
      }}
      onPointerUp={(event) => finishDrag(event.pointerId, true)}
      onLostPointerCapture={(event) => finishDrag(event.pointerId)}
      onPointerCancel={(event) => finishDrag(event.pointerId)}
    >
      ≡
    </button>
  );
}
