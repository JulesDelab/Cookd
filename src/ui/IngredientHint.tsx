import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type IngredientReference } from "../domain/ingredientMentions";

export function IngredientHint({
  text,
  ingredients,
}: {
  text: string;
  ingredients: IngredientReference[];
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const tooltip = useRef<HTMLSpanElement>(null);
  const pinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  function cancelClose() {
    clearTimeout(timer.current);
  }
  function show() {
    cancelClose();
    setOpen(true);
  }
  function close() {
    cancelClose();
    pinned.current = false;
    setOpen(false);
  }
  function leave() {
    cancelClose();
    timer.current = setTimeout(() => {
      if (!pinned.current) setOpen(false);
    }, 120);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const anchor = trigger.current?.getBoundingClientRect();
      const box = tooltip.current?.getBoundingClientRect();
      if (!anchor || !box) return;
      if (anchor.bottom < 0 || anchor.top > window.innerHeight) {
        close();
        return;
      }
      const left = Math.max(
        8,
        Math.min(
          anchor.left + anchor.width / 2 - box.width / 2,
          window.innerWidth - box.width - 8,
        ),
      );
      const above = anchor.top - box.height - 8;
      const top = Math.max(
        8,
        Math.min(
          above >= 8 ? above : anchor.bottom + 8,
          window.innerHeight - box.height - 8,
        ),
      );
      setPosition({ left, top });
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, ingredients]);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !trigger.current?.contains(event.target) &&
        !tooltip.current?.contains(event.target)
      )
        close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="ingredient-mention"
        aria-label={`Quantité pour « ${text} »`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") show();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") leave();
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) show();
        }}
        onBlur={close}
        onClick={() => {
          if (pinned.current) close();
          else {
            pinned.current = true;
            show();
          }
        }}
      >
        {text}
      </button>
      {open &&
        createPortal(
          <span
            ref={tooltip}
            id={id}
            role="tooltip"
            className="ingredient-tooltip"
            style={position}
            onPointerEnter={cancelClose}
            onPointerLeave={leave}
          >
            <span className="ingredient-tooltip-caption">
              Quantité totale pour la recette
            </span>
            {ingredients.map((ingredient) => (
              <span className="ingredient-tooltip-row" key={ingredient.lineId}>
                <strong>{ingredient.name}</strong>
                <span>{ingredient.quantity}</span>
              </span>
            ))}
          </span>,
          document.body,
        )}
    </>
  );
}
