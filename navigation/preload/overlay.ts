import { ipcRenderer } from "electron";
import { navigationEvents, onPageMessage } from "envim/shared/common/events";
import { cursorStyle, type IOverlayRect } from "envim/shared/common/overlay";

window.addEventListener("DOMContentLoaded", () => {
  const cursor = document.createElement("div");
  const hints = document.createElement("div");
  Object.assign(cursor.style, cursorStyle, { position: "absolute" });
  const pick = document.createElement("div");
  const hover = document.createElement("div");
  const selected = document.createElement("div");
  pick.style.cssText = "position:absolute;overflow:hidden;pointer-events:none";
  hover.style.cssText = "position:absolute;outline:2px dotted #9968cc;outline-offset:-2px";
  selected.style.cssText = "position:absolute;outline:2px solid #9968cc;outline-offset:-2px";
  pick.append(hover, selected);
  const selection = document.createElement("div");
  selection.style.cssText = "position:absolute;background:#9968cc55;outline:1px solid #9968cc";
  selection.hidden = true;
  document.body.append(pick, cursor, hints, selection);

  function place(element: HTMLElement, rect: IOverlayRect | null, scale: number) {
    element.hidden = !rect;
    if (!rect) return;
    element.style.transform = `translate(${rect.x * scale}px,${rect.y * scale}px)`;
    element.style.width = rect.width * scale + "px";
    element.style.height = rect.height * scale + "px";
  }

  onPageMessage(ipcRenderer, navigationEvents.page.overlayChanged, (_, state) => {
    place(pick, state.pick?.area ?? null, 1);
    if (state.pick) {
      place(hover, state.pick.hover, state.pick.zoom);
      place(selected, state.pick.selected, state.pick.zoom);
    }
    place(cursor, state.cursor, state.zoom);
    place(selection, state.selection ?? null, state.zoom);
    hints.replaceChildren(...state.hints.map(({ label, x, y }) => {
      const marker = document.createElement("span");
      marker.textContent = label;
      marker.style.cssText = "position:absolute;color:#211900;background:#ffdf60;border:1px solid #704d00;" +
        "font:bold 12px/16px monospace;border-radius:3px;padding:0 3px;transform-origin:top left;" +
        `transform:translate(${Math.min(innerWidth - 26 * state.zoom, x * state.zoom)}px,${Math.min(innerHeight - 19 * state.zoom, y * state.zoom)}px) scale(${state.zoom})`;
      return marker;
    }));
  });
});
