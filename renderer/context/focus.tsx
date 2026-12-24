import React from "react";

type FocusTarget = React.RefObject<HTMLElement | null>;

export interface FocusLayers {
  normal: FocusTarget;
  setDialogs?: React.Dispatch<React.SetStateAction<HTMLElement[]>>;
  last?: FocusTarget;
  primary?: FocusTarget;
  acp?: {
    panel: HTMLElement;
    input: FocusTarget;
    scroll: (direction: "up" | "down" | "pageup" | "pagedown" | "top" | "bottom") => void;
    cancel: () => void;
    submit: () => void;
    search: () => void;
    find: (step: 1 | -1) => void;
    clearSearch: () => void;
  };
}

export function resumeLayer(layers: FocusLayers) {
  for (const target of [layers.last, layers.primary]) {
    const element = target?.current;
    if (!element?.isConnected || element.closest("[inert], [hidden]") || !element.getClientRects().length ||
        getComputedStyle(element).visibility !== "visible") continue;
    element.focus();
    if (document.activeElement === element) return;
  }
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
      if (registry.last === command) registry.last = undefined;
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
    function changed() {
      setActive(document.activeElement);
      if (document.activeElement === document.body) queueMicrotask(fallback);
    }
    function down() { pressed = true; }
    function up() {
      pressed = false;
      queueMicrotask(fallback);
    }
    document.addEventListener("focus", changed, true);
    document.addEventListener("blur", changed, true);
    document.addEventListener("mousedown", down, true);
    document.addEventListener("mouseup", up, true);
    window.addEventListener("focus", up);
    fallback();
    changed();
    return () => {
      document.removeEventListener("focus", changed, true);
      document.removeEventListener("blur", changed, true);
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("mouseup", up, true);
      window.removeEventListener("focus", up);
    };
  }, [layers]);

  if (layers) return <FocusContext.Provider value={{ layers, active }}>{children}</FocusContext.Provider>;

  function rememberLayer(event: React.FocusEvent) {
    if (registry && layer && targets.some(target => target.current === event.target)) registry.last = command;
  }
  return <div style={{ display: "contents" }} onFocusCapture={rememberLayer}>{children}</div>;
}
