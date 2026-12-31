import { useEffect, useId, useRef, useState } from "react";

type Option<T> = { value: T; label: string };

export function Dropdown<T extends string | number>({
  label,
  ariaLabel,
  value,
  options,
  onChange,
  disabled,
  invalid,
}: {
  label: string;
  ariaLabel?: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef({ text: "", time: 0 });
  const [active, setActive] = useState<number>();
  const selected = options.findIndex((option) => option.value === value);
  const open = active !== undefined;

  function position() {
    const anchor = trigger.current?.getBoundingClientRect();
    const panel = list.current;
    if (!anchor || !panel) return;
    const below = window.innerHeight - anchor.bottom - 8;
    const above = anchor.top - 8;
    const upwards =
      below < Math.min(options.length * 40 + 2, 214) && above > below;
    panel.style.left = `${anchor.left}px`;
    panel.style.width = `${anchor.width}px`;
    panel.style.top = upwards ? "auto" : `${anchor.bottom}px`;
    panel.style.bottom = upwards
      ? `${window.innerHeight - anchor.top}px`
      : "auto";
    panel.style.setProperty(
      "--dropdown-space",
      `${Math.max(0, upwards ? above : below)}px`,
    );
  }

  useEffect(() => {
    if (!open) return;
    const reposition = () => position();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, options.length]);

  useEffect(() => {
    const panel = list.current;
    const option = active === undefined ? undefined : panel?.children[active];
    if (!panel || !option) return;
    const viewport = panel.getBoundingClientRect();
    const row = option.getBoundingClientRect();
    if (row.top < viewport.top) panel.scrollTop -= viewport.top - row.top;
    else if (row.bottom > viewport.bottom)
      panel.scrollTop += row.bottom - viewport.bottom;
  }, [active]);

  function close() {
    if (list.current?.matches(":popover-open")) list.current.hidePopover();
    setActive(undefined);
    search.current = { text: "", time: 0 };
  }

  function show(index = Math.max(0, selected)) {
    position();
    list.current?.showPopover();
    setActive(index);
  }

  function choose(index: number) {
    const option = options[index];
    if (option && !disabled) onChange(option.value);
    close();
  }

  // Keep the native control available to browsers without popovers.
  if (
    typeof HTMLElement === "undefined" ||
    !("showPopover" in HTMLElement.prototype)
  )
    return (
      <label>
        {label}
        <select
          aria-label={ariaLabel}
          aria-invalid={invalid}
          disabled={disabled}
          value={value}
          onChange={(event) =>
            onChange(options[event.target.selectedIndex].value)
          }
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    );

  return (
    <div className="dropdown-field">
      <label htmlFor={id}>{label}</label>
      <button
        ref={trigger}
        id={id}
        type="button"
        className="dropdown-trigger"
        role="combobox"
        aria-label={ariaLabel}
        aria-controls={`${id}-list`}
        aria-expanded={open}
        aria-invalid={invalid}
        aria-activedescendant={open ? `${id}-option-${active}` : undefined}
        disabled={disabled || options.length === 0}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          const { key } = event;
          if (key === "Tab" && open) close();
          else if (key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
          } else if ((key === "Enter" || key === " ") && open) {
            event.preventDefault();
            choose(active);
          } else if (
            key === "ArrowDown" ||
            key === "ArrowUp" ||
            key === "Home" ||
            key === "End"
          ) {
            event.preventDefault();
            if (!open) {
              show(
                key === "Home"
                  ? 0
                  : key === "End"
                    ? options.length - 1
                    : Math.max(0, selected),
              );
            } else {
              const next =
                key === "Home"
                  ? 0
                  : key === "End"
                    ? options.length - 1
                    : Math.max(
                        0,
                        Math.min(
                          options.length - 1,
                          active + (key === "ArrowDown" ? 1 : -1),
                        ),
                      );
              setActive(next);
            }
          } else if (
            key.length === 1 &&
            key !== " " &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          ) {
            event.preventDefault();
            const now = Date.now();
            const letter = key.toLocaleLowerCase("fr-CA");
            const previous =
              now - search.current.time < 700 ? search.current.text : "";
            const term = previous === letter ? letter : previous + letter;
            search.current = { text: term, time: now };
            const start = (active ?? selected) + (term.length === 1 ? 1 : 0);
            for (let offset = 0; offset < options.length; offset++) {
              const index = (Math.max(0, start) + offset) % options.length;
              if (
                options[index].label.toLocaleLowerCase("fr-CA").startsWith(term)
              ) {
                if (open) setActive(index);
                else show(index);
                break;
              }
            }
          }
        }}
      >
        <span>{options[selected]?.label}</span>
      </button>
      <ul
        ref={list}
        id={`${id}-list`}
        className="dropdown-panel dropdown-options"
        role="listbox"
        aria-label={ariaLabel ?? label}
        popover="auto"
        onToggle={(event) => {
          if (event.newState === "closed") close();
        }}
      >
        {options.map((option, index) => (
          <li
            key={option.value}
            id={`${id}-option-${index}`}
            role="option"
            aria-selected={option.value === value}
            data-active={index === active || undefined}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(index)}
          >
            {option.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
