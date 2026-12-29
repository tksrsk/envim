import { ipcRenderer } from "electron";

import { browserEvents, pageMessage } from "envim/shared/common/events";

let frame: HTMLIFrameElement | undefined;

export function showApp(title: string, html: string) {
  document.title = title;
  if (frame) return;

  document.documentElement.setAttribute("style", "color-scheme: light dark");
  frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("style", "position: fixed; width: 100%; height: 100%; inset: 0; border: 0");
  // At the end, so that what the app says itself wins and its doctype stays first. The base keeps `#` links in the app.
  frame.srcdoc = `${html}<meta name="color-scheme" content="light dark"><base href="about:srcdoc">`;
  window.addEventListener("message", ({ source, data }) => {
    if (source === frame?.contentWindow) ipcRenderer.send(...pageMessage(browserEvents.page.appMessaged, data));
  });
  document.body.replaceChildren(frame);
}

export function postApp(message: unknown) {
  frame?.contentWindow?.postMessage(message, "*");
}
