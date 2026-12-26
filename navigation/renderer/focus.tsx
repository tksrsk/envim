import React from "react";

type FocusTarget = React.RefObject<HTMLElement | null>;

export interface FocusLayers {
  normal: FocusTarget;
  primary?: FocusTarget;
  acp?: {
    panel: HTMLElement;
    messages: () => HTMLElement | null | undefined;
    cancel: () => void;
    search: () => void;
    find: (step: 1 | -1) => void;
    clearSearch: () => void;
  };
}

interface FocusContextType {
  layers?: FocusLayers;
  active: Element | null;
}

interface FocusProviderProps {
  targets?: FocusTarget[];
  layers?: FocusLayers;
  layer?: "primary" | "secondary";
  children: React.ReactNode;
}

const FocusContext = React.createContext<FocusContextType>({ active: null });
export const useFocus = () => React.useContext(FocusContext);

export function FocusProvider({ targets = [], layers, layer, children }: FocusProviderProps) {
  const context = useFocus();
  const registry = layers ?? context.layers;
  const [active, setActive] = React.useState<Element | null>(null);
  const command = targets[0];

  React.useLayoutEffect(() => {
    if (!layer || !registry || !command) return;
    if (layer === "primary") registry.primary = command;
    return () => {
      const previous = document.activeElement;
      if (targets.some(target => target.current === previous)) {
        queueMicrotask(() => {
          if (document.activeElement === document.body || document.activeElement === previous) {
            registry.normal.current?.focus({ preventScroll: true });
          }
        });
      }
      if (registry.primary === command) registry.primary = undefined;
    };
  }, [registry, layer, command]);

  React.useEffect(() => {
    if (!layers) return;
    let pressed = false;
    function fallback() {
      if (!pressed && document.activeElement === document.body && !window.getSelection()?.toString()) {
        layers?.normal.current?.focus({ preventScroll: true });
      }
    }
    function onFocusChange() {
      setActive(document.activeElement);
      if (document.activeElement === document.body) queueMicrotask(fallback);
    }
    function onMouseDown() { pressed = true; }
    function onMouseUp() {
      pressed = false;
      queueMicrotask(fallback);
    }
    document.addEventListener("focus", onFocusChange, true);
    document.addEventListener("blur", onFocusChange, true);
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("mouseup", onMouseUp, true);
    window.addEventListener("focus", onMouseUp);
    fallback();
    onFocusChange();
    return () => {
      document.removeEventListener("focus", onFocusChange, true);
      document.removeEventListener("blur", onFocusChange, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("mouseup", onMouseUp, true);
      window.removeEventListener("focus", onMouseUp);
    };
  }, [layers]);

  return layers ? <FocusContext.Provider value={{ layers, active }}>{children}</FocusContext.Provider> : <>{children}</>;
}
