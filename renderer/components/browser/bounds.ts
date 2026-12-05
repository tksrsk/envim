import React from "react";

import type { IBrowserViewport } from "common/interface";
import { useWorkspace } from "renderer/context/workspace";
import { Emit } from "renderer/utils/emit";
import { menuLayoutEvent, menuOverlaps } from "renderer/components/menu";

export function useBrowserBounds(slot: React.RefObject<HTMLDivElement | null>, visible: boolean, tabId: number,
  viewport: IBrowserViewport | undefined, zoom: number, onReveal: () => void) {
  const { active, emit } = useWorkspace();
  const [snapshot, setSnapshot] = React.useState<{ tabId: number; image: string }>();
  const recapture = React.useRef<() => void>(undefined);

  React.useLayoutEffect(() => {
    const element = slot.current;
    if (!visible || !active || !element) return;
    let last = "";
    let capturing = false;
    let disposed = false;
    function send(rect: { x: number; y: number; width: number; height: number } | null) {
      const key = JSON.stringify(rect);
      if (last === key) return;
      const reveal = last === "null" && rect;
      last = key;
      void Emit.send("browser:bounds:update", rect, emit.workspaceId).then(() => rect && setSnapshot(undefined));
      if (reveal) onReveal();
    }
    function capture(): Promise<void> {
      const { x, y, width, height } = element!.getBoundingClientRect();
      capturing = true;
      return Emit.send<string | undefined>("browser:snapshot", tabId, { x, y, width, height }).then(image => {
        capturing = false;
        if (image) setSnapshot({ tabId, image });
      });
    }
    function layout() {
      const bounds = element!.getBoundingClientRect();
      if (!menuOverlaps(bounds)) return send({
        x: Math.round(bounds.x), y: Math.round(bounds.y),
        width: Math.round(bounds.width), height: Math.round(bounds.height),
      });
      if (last === "null" || capturing) return;
      void capture().then(() => requestAnimationFrame(() => disposed || (menuOverlaps(element!.getBoundingClientRect()) ? send(null) : layout())));
    }
    recapture.current = () => { if (last === "null") void capture(); };
    const observer = new ResizeObserver(layout);
    observer.observe(element);
    window.addEventListener("resize", layout);
    document.addEventListener("scroll", layout, true);
    document.addEventListener(menuLayoutEvent, layout);
    layout();
    return () => {
      disposed = true;
      recapture.current = undefined;
      observer.disconnect();
      window.removeEventListener("resize", layout);
      document.removeEventListener("scroll", layout, true);
      document.removeEventListener(menuLayoutEvent, layout);
      void Emit.send("browser:bounds:update", null);
    };
  }, [visible, active, tabId, viewport]);

  React.useEffect(() => { recapture.current?.(); }, [zoom]);

  return snapshot?.tabId === tabId ? snapshot.image : undefined;
}
