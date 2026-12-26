import { neovimEvents } from "envim/shared/common/events";
import type { IMessage } from "envim/shared/common/types/neovim";
import type { Workspace } from "envim/neovim/main/workspace";

type Content = [number, string, number][];

const statusEvents = {
  mode: neovimEvents.notice.messageModeChanged,
  command: neovimEvents.notice.messageCommandChanged,
  ruler: neovimEvents.notice.messageRulerChanged,
};

export class Messages {
  private visible: (IMessage & { updatedAt: number })[] = [];
  private batch: "none" | "empty" | "other" = "none";
  private dirty = false;

  constructor(private readonly workspace: Workspace) {}

  show(kind: string, content: Content, replaceLast: boolean, history: boolean, append: boolean, id: number | string, _trigger: string) {
    const message = this.convert(kind, content);
    this.batch = this.batch === "none" && kind === "empty" ? "empty" : "other";
    if (kind !== "empty") {
      this.expire();
      if (kind === "") id = -1;
      this.visible = this.merge(this.visible, { ...message, id, updatedAt: Date.now() }, replaceLast, append);
      this.dirty = true;
    }
    if (history) {
      this.workspace.emit.send(neovimEvents.notice.messageHistoryAdded, [{ ...message, append }], false);
    }
  }

  clear() {
    this.visible = [];
    this.dirty = true;
  }

  showHistory(entries: [string, Content, boolean][]) {
    const messages = entries.reduce<IMessage[]>((messages, [kind, content, append]) =>
      this.merge(messages, this.convert(kind, content), false, append), []);
    this.workspace.emit.send(neovimEvents.notice.messageHistoryAdded, messages, true);
  }

  status(kind: keyof typeof statusEvents, content: Content) {
    this.workspace.emit.update(statusEvents[kind], true, this.convert(kind, content));
  }

  flush() {
    if (this.batch === "empty") this.clear();
    this.expire();
    if (this.dirty) {
      this.workspace.emit.send(neovimEvents.notice.messageShown, this.visible.map(({ updatedAt, ...message }) => message));
    }
    this.batch = "none";
    this.dirty = false;
  }

  private expire() {
    const now = Date.now();
    const visible = this.visible.filter(message => message.kind === "confirm" || now - message.updatedAt < 1000);
    if (visible.length !== this.visible.length) {
      this.visible = visible;
      this.dirty = true;
    }
  }

  private convert(kind: string, content: Content): IMessage {
    return { kind, contents: content.map(([hl, content]) => ({ hl: String(hl), content })) };
  }

  private merge<T extends IMessage>(messages: T[], message: T, replaceLast: boolean, append: boolean): T[] {
    const index = message.id === undefined ? -1 : messages.findIndex(item => item.id === message.id);
    if (index >= 0) return messages.map((item, i) => i === index ? message : item);
    const last = messages[messages.length - 1];
    if (append && last) message = { ...message, contents: [...last.contents, ...message.contents] };
    return [...(last && (append || replaceLast) ? messages.slice(0, -1) : messages), message];
  }
}
