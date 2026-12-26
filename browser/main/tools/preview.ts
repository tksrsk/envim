import * as Electron from "electron";
import { randomUUID } from "crypto";

import { neovimEvents } from "envim/shared/common/events";
import type { SharedBrowser } from "envim/browser/main/tools/sharedbrowser";
import type { WorkspaceEmit } from "envim/shared/main/emit";

export const showMockTool = {
  name: "show_mock",
  description: "Create or update the interactive mockup shown beside this ACP chat. Use this to prototype UI without a repository, development server, or installed dependencies. "
    + "Send html with a complete self-contained HTML document with inline CSS and JS and sample data to create or replace it. "
    + "The result reports the shared tab ID and the source path of the HTML file. If you can edit files, change the mockup by editing the source file directly and then call show_mock with no arguments to reload it; "
    + "if you cannot edit files, for example in plan mode, send the complete html again. "
    + "Calling with no arguments also reports the source path when you no longer know it. "
    + "Use location.hash to store UI state and restore it on load. Use browser_tabs to select the preview and browser_snapshot to inspect it.",
  inputSchema: {
    type: "object" as const,
    properties: {
      html: { type: "string", description: "Complete interactive HTML document. Omit to reload the source file." },
    },
  },
};

const HINT = "Edit source directly and call show_mock without html to reload, if you can edit files.";

function baseUrl(url: string): string {
  return url.split(/[?#]/)[0];
}

export class MockPreview {
  private pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly shared: SharedBrowser, private readonly emit: WorkspaceEmit, private readonly sessionDirectory: () => Promise<string>) {}

  show(args: Record<string, unknown> | undefined, signal: AbortSignal) {
    const operation = this.pending.then(() => this.update(args ?? {}, signal));
    this.pending = operation.catch(() => {});
    return operation;
  }

  private async write(path: string, html: unknown): Promise<void> {
    if (html === undefined) {
      if (!await this.emit.share(neovimEvents.request.functionCall, "filereadable", [path])) throw new Error("There is no mockup yet. Send html first.");
      return;
    }
    if (typeof html !== "string") throw new Error("Expected html as a string.");
    await this.emit.share(neovimEvents.internal.luaCall, "envim_write_blob", [path, Buffer.from(html).toString("base64"), false]);
  }

  private async update({ html }: Record<string, unknown>, signal: AbortSignal) {
    const path = `${await this.sessionDirectory()}/mock.html`;
    await this.write(path, html);
    signal.throwIfAborted();

    const url = new URL(`file://${path}`).href;
    const tab = Electron.webContents.getAllWebContents().find(contents => this.shared.shareable(contents) && baseUrl(contents.getURL()) === url);
    if (!tab) {
      const guest = await this.shared.open(url, signal);
      return { tab: guest.id, opened: true, source: path, hint: HINT };
    }

    const next = new URL(tab.getURL());
    next.searchParams.set("revision", randomUUID());
    this.shared.share(tab.id);
    await tab.loadURL(next.href);
    return { tab: tab.id, opened: false, source: path, hint: HINT };
  }
}
