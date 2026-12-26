import { acpEvents } from "envim/shared/common/events/acp";
import { appEvents } from "envim/shared/common/events/app";
import { browserEvents } from "envim/shared/common/events/browser";
import type { IEvent, IEventRange, IEventReply } from "envim/shared/common/events/define";
import { mcpEvents } from "envim/shared/common/events/mcp";
import { navigationEvents } from "envim/shared/common/events/navigation";
import { neovimEvents } from "envim/shared/common/events/neovim";

export * from "envim/shared/common/events/define";
export type { IPageHints } from "envim/shared/common/events/navigation";
export { acpEvents, appEvents, browserEvents, mcpEvents, navigationEvents, neovimEvents };

// Everything that the renderer may ask main for.
export const requestEvents: IEvent<"request", IEventRange, any[], any, boolean>[] =
  [appEvents, neovimEvents, acpEvents, mcpEvents, browserEvents].flatMap(events => Object.values(events.request));

// The events that a form may answer with. A form of a workspace answers with an event of that workspace.
export type IFormReply<R extends IEventRange = IEventRange> = IEventReply<
  | typeof appEvents.request.presetReply | typeof appEvents.local.bookmarkReply | typeof appEvents.local.debugFilterReply
  | typeof acpEvents.request.authAuthenticate | typeof acpEvents.request.elicitationReply | typeof acpEvents.request.sessionReply
  | typeof acpEvents.local.promptFormReply | typeof acpEvents.local.settingReply
  | typeof browserEvents.request.loginReply | typeof browserEvents.request.certificateReply | typeof browserEvents.request.passwordReply
  | typeof browserEvents.local.engineReply, R>;
