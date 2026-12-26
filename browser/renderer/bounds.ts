import React from "react";

import { browserEvents, appEvents } from "envim/shared/common/events";
import type { IBrowserViewport } from "envim/shared/common/types/browser";
import { Emit } from "envim/shared/renderer/emit";
import { menuOverlaps } from "envim/shared/renderer/menu";
import { onDomEvent } from "envim/shared/renderer/domevent";

export function useBrowserBounds(slot: React.RefObject<HTMLDivElement | null>, tabId: number,
  viewport: IBrowserViewport | undefined, zoom: number) {
  const [snapshot, setSnapshot] = React.useState<{ tabId: number; image: string }>();
  const recapture = React.useRef<() => void>(undefined);

  React.useLayoutEffect(() => {
    const element = slot.current;
    if (!element) return;
    let last = "";
    let capturing = false;
    let disposed = false;
    function send(rect: { x: number; y: number; width: number; height: number } | null) {
      const key = JSON.stringify(rect);
      if (last === key) return;
      last = key;
      void Emit.send(browserEvents.request.boundsUpdate, rect, tabId).then(() => rect && setSnapshot(undefined));
    }
    function capture(): Promise<void> {
      const { x, y, width, height } = element!.getBoundingClientRect();
      capturing = true;
      return Emit.send(browserEvents.request.snapshotTake, tabId, { x, y, width, height }).then(image => {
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
    const release = onDomEvent(document, appEvents.dom.menuChanged, layout);
    layout();
    return () => {
      disposed = true;
      recapture.current = undefined;
      observer.disconnect();
      window.removeEventListener("resize", layout);
      document.removeEventListener("scroll", layout, true);
      release();
      void Emit.send(browserEvents.request.boundsUpdate, null);
    };
  }, [tabId, viewport]);

  React.useEffect(() => { recapture.current?.(); }, [zoom]);

  return snapshot?.tabId === tabId ? snapshot.image : undefined;
}
