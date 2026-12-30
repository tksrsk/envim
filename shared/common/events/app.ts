import type { IAppState, INotification } from "envim/shared/common/types/app";
import type { IFormRequest } from "envim/shared/common/schema";
import type { ISetting } from "envim/shared/common/setting";

import { dom, internal, local, notice, request, workspaceLocal } from "envim/shared/common/events/define";

type Theme = "dark" | "light";

export const appEvents = {
  request: {
    selectionCopy: request<[rect: { x: number; y: number; width: number; height: number }], boolean>("app:selection:copy"),
    pointerClick: request<[x: number, y: number, leave?: boolean]>("app:pointer:click"),
    windowInit: request("app:window:init"),
    settingSave: request<[setting: ISetting], Omit<ISetting, "presets">>("app:setting:save"),
    presetReply: request<[type: string, path: string, action?: string, values?: unknown]>("app:preset:reply"),
    themeSet: request<[theme?: Theme], Theme>("app:theme:set"),
  },
  internal: {
    themeSync: internal("app:theme:sync"),
  },
  notice: {
    windowResized: notice<[width: number, height: number]>("app:window:resized"),
    settingChanged: notice<[setting: ISetting]>("app:setting:changed"),
    stateChanged: notice<[state: IAppState]>("app:state:changed"),
    themeChanged: notice<[theme: Theme]>("app:theme:changed"),
    notificationAdded: notice<[workspaceId: string, notification: INotification]>("app:notification:added"),
    notificationResolved: notice<[workspaceId: string, sessionId: string, childSessionId: string]>("app:notification:resolved"),
    formRequested: notice<[form: IFormRequest<"global">]>("app:form:requested"),
  },
  local: {
    workspaceFormRequested: workspaceLocal<[form: IFormRequest<"workspace">]>("app:workspace-form:requested"),
    debugFilterReply: workspaceLocal<[action?: string, values?: { filter?: string }]>("app:debug-filter:reply"),
    bookmarkReply: local<[original: string | undefined, action?: string, values?: { name: string; path: string }]>("app:bookmark:reply"),
    ipcTraced: local<[direction: "send" | "receive", event: string, ...args: unknown[]]>("app:ipc:traced"),
  },
  dom: {
    dialogChanged: dom("app:dialog:changed"),
    menuChanged: dom("app:menu:changed"),
  },
};
