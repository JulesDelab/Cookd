import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function RecipeActions({
  children,
  onHeightChange,
  className = "",
}: {
  children: ReactNode;
  onHeightChange: (height: number) => void;
  className?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = bar.current!;
    const measure = () => {
      const height = element.offsetHeight;
      setHeight(height);
      onHeightChange(height);
    };
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(element);
    return () => {
      observer.disconnect();
      onHeightChange(0);
    };
  }, [onHeightChange]);
  return (
    <div
      className="recipe-action-space"
      style={{
        minHeight: `calc(${height + 38}px + env(safe-area-inset-bottom))`,
      }}
    >
      <div ref={bar} className={`recipe-action-bar ${className}`}>
        {children}
      </div>
    </div>
  );
}
