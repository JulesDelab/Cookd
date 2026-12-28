import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function RecipeActions({ children }: { children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = bar.current!;
    const measure = () => setHeight(element.offsetHeight);
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className="recipe-action-space"
      style={{
        minHeight: `calc(${height + 38}px + env(safe-area-inset-bottom))`,
      }}
    >
      <div ref={bar} className="recipe-action-bar">
        {children}
      </div>
    </div>
  );
}
