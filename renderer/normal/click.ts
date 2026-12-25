import { isEditable } from "common/normalKeys";
import type { FocusLayers } from "renderer/context/focus";
import { Emit } from "renderer/utils/emit";

type Point = { x: number; y: number };

let queue = Promise.resolve();

/** A real click on the app window. Clicks run one at a time, so that each sees its own mouseup. */
export function appClick(point: Point, layers?: FocusLayers) {
  queue = queue.then(() => click(point, layers));
  return queue;
}

function click({ x, y }: Point, layers?: FocusLayers) {
  const hit = document.elementFromPoint(x, y);
  // The Neovim screen is not focusable by itself.
  const grid = !!hit?.closest(".envim-grid") && !hit.closest(".envim-grid-fab");

  // Leaving the window first lets a hover menu closed by the keyboard open again. With a menu open it would
  // close its submenus.
  const leave = !document.querySelector("[data-menu-dropdown]");

  return new Promise<void>(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("mouseup", done, true);
      // Fields keep the keyboard; everything else returns to normal mode.
      requestAnimationFrame(() => {
        if (grid) layers?.primary?.current?.focus({ preventScroll: true });
        else if (!isEditable(document.activeElement)) layers?.normal.current?.focus({ preventScroll: true });
        resolve();
      });
    };
    window.addEventListener("mouseup", done, true);
    // A click inside an iframe sends no mouseup here.
    const timer = setTimeout(done, 300);
    void Promise.resolve(Emit.send("app:click", x, y, leave)).catch(done);
  });
}
