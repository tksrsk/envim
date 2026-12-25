import { isEditable } from "common/normalKeys";
import type { FocusLayers } from "renderer/context/focus";
import { Emit } from "renderer/utils/emit";

type Point = { x: number; y: number };

let queue = Promise.resolve();

export function appClick(point: Point, layers?: FocusLayers) {
  queue = queue.then(() => click(point, layers));
  return queue;
}

function click({ x, y }: Point, layers?: FocusLayers) {
  const hit = document.elementFromPoint(x, y);
  const grid = !!hit?.closest(".envim-grid") && !hit.closest(".envim-grid-fab");

  const leave = !document.querySelector("[data-menu-dropdown]");

  return new Promise<void>(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("mouseup", done, true);
      requestAnimationFrame(() => {
        if (grid) layers?.primary?.current?.focus({ preventScroll: true });
        else if (!isEditable(document.activeElement)) layers?.normal.current?.focus({ preventScroll: true });
        resolve();
      });
    };
    window.addEventListener("mouseup", done, true);
    const timer = setTimeout(done, 300);
    void Promise.resolve(Emit.send("app:click", x, y, leave)).catch(done);
  });
}
