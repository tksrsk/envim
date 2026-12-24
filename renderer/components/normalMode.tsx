import { scrollDelta } from "common/normalKeys";
import React from "react";
import { createPortal } from "react-dom";
import { useFocus } from "renderer/context/focus";
import { useCursor } from "renderer/context/cursor";
import { cursorMotion } from "renderer/utils/cursorMotion";

interface Props {
  input: React.RefObject<HTMLInputElement | null>;
  dialogSlot?: HTMLElement;
  resume: () => void;
}

function scroll(target: HTMLElement, x: number, y: number, dx: number, dy: number) {
  if (target.closest(".envim-grid")) {
    target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, clientX: x, clientY: y, deltaX: dx, deltaY: dy }));
    return;
  }
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if ((dx ? el.scrollWidth > el.clientWidth : el.scrollHeight > el.clientHeight) &&
      /auto|scroll/.test(dx ? style.overflowX : style.overflowY)) {
      el.scrollBy(dx, dy);
      return;
    }
  }
}

function click(target: HTMLElement, x: number, y: number) {
  const menu = target.closest("[data-hint-menu]");
  if (menu) {
    menu.dispatchEvent(new CustomEvent("envim:hint-open"));
    document.dispatchEvent(new Event("envim:show-hints"));
  } else if (target.closest(".envim-grid-canvas") || target.matches(".envim-grid")) {
    // Grid cells are painted, so Neovim needs the press/release coordinates.
    for (const type of ["mousedown", "mouseup"]) {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
    }
  } else {
    if (target.matches("input,textarea,select")) target.focus();
    target.click();
  }
}

export function NormalMode({ input, resume, dialogSlot }: Props) {
  const { layers } = useFocus();
  const { cell, move, page, hit } = useCursor();
  const { x, y, width, height } = cell;
  const [active, setActive] = React.useState(false);

  const previousSlot = React.useRef(dialogSlot);
  React.useLayoutEffect(() => {
    if (previousSlot.current === dialogSlot) return;
    previousSlot.current = dialogSlot;
    input.current?.focus({ preventScroll: true });
  }, [dialogSlot, input]);

  React.useEffect(() => {
    const place = (event: Event) => move((event as CustomEvent<{ x: number; y: number }>).detail);
    document.addEventListener("envim:hint-target", place);
    return () => document.removeEventListener("envim:hint-target", place);
  }, [move]);

  const overlay = window.envimIPC.overlay;
  React.useLayoutEffect(() => {
    overlay({ cursor: active ? cell : null });
  }, [active, cell, overlay]);
  React.useEffect(() => () => overlay({ cursor: null }), [overlay]);

  function keydown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.altKey) return;
    const key = event.key;
    const ctrl = event.ctrlKey || event.metaKey;
    if (dialogSlot && (key === "Tab" || key === "Escape")) return;
    const { target, browser } = hit();
    if (ctrl && !browser && !["h", "j", "k", "l", "u", "d"].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (dialogSlot) {
      const dialog = dialogSlot.closest<HTMLElement>('[role="dialog"]');
      if (!dialog) return;
      if (!ctrl && key === "i") {
        const fields = dialog.querySelectorAll<HTMLElement>("input:not([readonly], [type=hidden]), textarea, select, iframe");
        return [...fields].find(field => !field.matches(":disabled") && field.getClientRects().length)?.focus();
      }
      if (!ctrl && key === "f") {
        if (!event.repeat) document.dispatchEvent(new Event("envim:show-hints"));
        return;
      }
      const next = !ctrl && cursorMotion(key, cell, window.innerWidth, window.innerHeight);
      if (next) return move(next);
      if (!(target instanceof HTMLElement) || !dialog.contains(target)) return;
      if (!ctrl && key === "Enter" && !event.repeat) click(target, x, y);
      if (ctrl) scroll(target, x, y, 0, (key === "k" || key === "u" ? -1 : 1) * height * 3);
      return;
    }
    const acp = layers?.acp;
    if (acp?.panel.contains(target)) {
      if (ctrl && target) {
        for (let el: Element | null = target; el && acp.panel.contains(el); el = el.parentElement) {
          if (!(el instanceof HTMLElement)) continue;
          const delta = scrollDelta(key, el.clientHeight);
          if (!delta) return;
          const horizontal = !!delta.x;
          const extent = horizontal ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
          const offset = horizontal ? el.scrollLeft : el.scrollTop;
          if (extent <= 0 || ((delta.x || delta.y) < 0 ? offset <= 0 : offset >= extent - 0.5)) continue;
          const style = window.getComputedStyle(el);
          if (!/auto|scroll/.test(horizontal ? style.overflowX : style.overflowY)) continue;
          el.scrollBy({ left: delta.x, top: delta.y, behavior: "smooth" });
          return;
        }
        if (!target.closest(".acp-messages")) {
          if (key === "j" || key === "k") acp.scroll(key === "j" ? "down" : "up");
          if (key === "d" || key === "u") acp.scroll(key === "d" ? "pagedown" : "pageup");
        }
        return;
      } else {
        switch (key) {
          case "i": return acp.input.current?.focus();
          case "g": return acp.scroll("top");
          case "G": return acp.scroll("bottom");
          case "q": return acp.cancel();
          case "n": case "N": return acp.find(key === "n" ? 1 : -1);
          case "/": return acp.search();
          case "Escape": return acp.clearSearch();
          case "Enter": if (target === acp.input.current) return acp.submit(); break;
        }
      }
    }
    if (!ctrl) {
      const next = cursorMotion(key, cell, window.innerWidth, window.innerHeight);
      if (next) return move(next);
      if (key === "i") {
        if (browser) return browser.focus();
        if (page.current && (!layers?.last || layers.last === layers.primary)) return page.current.focus();
        return resume();
      }
    }
    if (!ctrl && key === "f" && !event.repeat) {
      document.dispatchEvent(new Event("envim:show-hints"));
      return;
    }
    if (browser) {
      const { command, cursorRect } = browser;
      if (ctrl) {
        switch (key) {
          case "r": return void command("reload");
          case "o": return void command("back");
          case "i": return void command("forward");
          case "h": case "j": case "k": case "l": case "u": case "d":
            return void command("scroll", { direction: key, point: cursorRect() });
          case "t": return browser.open();
        }
        return;
      }
      switch (key) {
        case "n": case "N": return browser.find(key === "n");
        case "g": case "G": return browser.edge(key === "g");
        case "v": case "V": return browser.toggleSelection(key === "V", event.repeat);
        case "y": case "Y": return browser.capture(key === "Y");
        case "-": case "+": return void command("zoom", key === "-" ? -0.1 : 0.1);
        case "Tab": return browser.cycle(event.shiftKey ? -1 : 1);
        case "q": return browser.close();
        case ":": return browser.address();
        case "/": return browser.search();
        case "Escape": return browser.escape();
        case "Enter": return void command("cursor-click", cursorRect());
      }
      return;
    }
    if (!(target instanceof HTMLElement)) return;
    if (!ctrl && key === "Enter" && !event.repeat) click(target, x, y);
    if (ctrl) {
      const dx = key === "h" ? -width * 3 : key === "l" ? width * 3 : 0;
      const dy = key === "u" || key === "d" ? window.innerHeight / 2 : height * 3;
      scroll(target, x, y, dx, dx ? 0 : key === "k" || key === "u" ? -dy : dy);
    }
  }

  const receiver = (
    <input ref={input} readOnly tabIndex={-1} aria-label="Envim normal mode" className="envim-normal"
      data-autofocus={dialogSlot ? true : undefined}
      onFocus={() => setActive(true)} onBlur={() => setActive(false)} onKeyDown={keydown}
      style={{ position: "fixed", width: 1, height: 1, opacity: 0, pointerEvents: "none" }} />
  );
  return dialogSlot ? createPortal(receiver, dialogSlot) : receiver;
}
