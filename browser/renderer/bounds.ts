import React from "react";

import { browserEvents, appEvents } from "envim/shared/common/events";
import type { IBrowserViewport } from "envim/shared/common/types/browser";
import { Emit } from "envim/shared/renderer/emit";
import { menuOverlaps } from "envim/shared/renderer/menu";
import { onDomEvent } from "envim/shared/renderer/domevent";

export function useBrowserBounds(slot: React.RefObject<HTMLDivElement | null>, tabId: number,
  viewport: IBrowserViewport | undefined, zoom: number, freeze: boolean,
  ready: React.RefObject<Promise<boolean> | null>, setAnchor: (value: undefined) => void) {
  const [snapshot, setSnapshot] = React.useState<{ tabId: number; image: string; generation: number }>();
  const generation = React.useRef(0);
  const refresh = React.useRef<(force?: boolean) => void>(undefined);
  const painted = React.useRef<(id: number, success: boolean) => void>(undefined);
  const frozen = React.useRef(false);

  React.useLayoutEffect(() => {
    const element = slot.current;
    if (!element) return;
    let last = "";
    let pending: ReturnType<typeof Promise.withResolvers<boolean>> | undefined;
    let failed = false;

    async function send(rect: { x: number; y: number; width: number; height: number } | null) {
      const key = JSON.stringify(rect);
      if (last === key) return;
      last = key;
      await Emit.send(browserEvents.request.boundsUpdate, rect, tabId);
    }
    function clear() {
      generation.current++;
      pending?.resolve(false);
      pending = undefined;
      failed = false;
      ready.current = null;
    }
    function fail(id: number) {
      if (id !== generation.current) return;
      failed = true;
      pending?.resolve(false);
      if (frozen.current) setAnchor(undefined);
    }
    painted.current = (id, success) => {
      if (!success) return fail(id);
      // Leave one full paint between image load and hiding the native view.
      requestAnimationFrame(() => requestAnimationFrame(async () => {
        if (id !== generation.current) return;
        try {
          await send(null);
          if (id === generation.current) pending?.resolve(true);
        } catch (error) {
          console.error("Cannot hide browser view", error);
          fail(id);
        }
      }));
    };
    function layout(force = false) {
      const bounds = element!.getBoundingClientRect();
      const { x, y, width, height } = bounds;
      const menu = menuOverlaps(bounds);
      if (!menu && !frozen.current) {
        if (pending) {
          clear();
          setSnapshot(undefined);
        }
        void send({
          x: Math.round(x), y: Math.round(y),
          width: Math.round(width), height: Math.round(height),
        }).catch(error => console.error("Cannot restore browser view", error));
        return;
      }
      if (pending && !force) {
        if (frozen.current && failed) setAnchor(undefined);
        return;
      }
      clear();
      const id = generation.current;
      pending = Promise.withResolvers<boolean>();
      ready.current = pending.promise;
      void Emit.send(browserEvents.request.snapshotTake, tabId, { x, y, width, height }).then(image => {
        if (id !== generation.current) return;
        if (!image) return fail(id);
        setSnapshot({ tabId, image, generation: id });
      }).catch(error => {
        console.error("Browser snapshot failed", error);
        fail(id);
      });
    }
    refresh.current = layout;
    const update = () => layout();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    document.addEventListener("scroll", update, true);
    const release = onDomEvent(document, appEvents.dom.menuChanged, update);
    layout();
    return () => {
      clear();
      refresh.current = undefined;
      painted.current = undefined;
      observer.disconnect();
      window.removeEventListener("resize", update);
      document.removeEventListener("scroll", update, true);
      release();
      void Emit.send(browserEvents.request.boundsUpdate, null);
    };
  }, [tabId, viewport, ready, setAnchor]);

  const previousZoom = React.useRef(zoom);
  React.useLayoutEffect(() => {
    frozen.current = freeze;
    refresh.current?.(previousZoom.current !== zoom);
    previousZoom.current = zoom;
  }, [freeze, zoom]);

  if (snapshot?.tabId !== tabId || snapshot.generation !== generation.current) return;
  return {
    src: snapshot.image,
    generation: snapshot.generation,
    onLoad: () => painted.current?.(snapshot.generation, true),
    onError: () => painted.current?.(snapshot.generation, false),
  };
}
