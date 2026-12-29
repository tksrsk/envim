import type { IBrowserDropSide, IBrowserPassword, IBrowserTabCommand } from "envim/shared/common/types/browser";
import type { IPageApi } from "envim/shared/common/pageapi";
import type { IPickRects } from "envim/shared/common/overlay";

import { local, notice, noticeWithId, page, request, requestWithId } from "envim/shared/common/events/define";

type Rectangle = { x: number; y: number; width: number; height: number };
type Account = { user: string; password: string };

export const browserEvents = {
  request: {
    tabOpen: request<[url: string]>("browser:tab:open"),
    tabSelect: request<[kind: "group" | "tab", id: string | number, reveal?: boolean]>("browser:tab:select"),
    tabClose: request<[id: number]>("browser:tab:close"),
    tabMove: request<[id: number, groupId: string, side: IBrowserDropSide]>("browser:tab:move"),
    tabControl: request<[id: number, ...command: IBrowserTabCommand], unknown>("browser:tab:control"),
    groupMove: request<[id: string, target: string]>("browser:group:move"),
    groupMerge: request<[id: string, target: string]>("browser:group:merge"),
    boundsUpdate: request<[bounds: Rectangle | null, tabId?: number]>("browser:bounds:update"),
    deviceList: request<[], string[]>("browser:device:list"),
    snapshotTake: request<[id: number, bounds: Rectangle, mode?: "thumbnail"], string>("browser:snapshot:take"),
    shareToggle: request<[id: number, share: boolean]>("browser:share:toggle"),
    // The id is the id of the tab.
    loginReply: requestWithId<[action?: string, values?: { user: string; password?: string }]>("browser:login:reply"),
    certificateReply: requestWithId<[host: string, url: string, action?: string, values?: unknown]>("browser:certificate:reply"),
    passwordList: request<[], IBrowserPassword[]>("browser:password:list"),
    passwordFill: request<[id: number, host: string, user: string, submit: boolean]>("browser:password:fill"),
    passwordEdit: request<[host: string, user?: string]>("browser:password:edit"),
    passwordReply: request<[host: string, user: string | undefined, action?: string, values?: Account]>("browser:password:reply"),
  },
  notice: {
    surfaceRevealed: notice("browser:surface:revealed"),
    passwordChanged: notice<[passwords: IBrowserPassword[]]>("browser:password:changed"),
    // The id is the id of the tab.
    focusReleased: noticeWithId("browser:focus:released"),
    elementPicked: noticeWithId<[token: string, sessionId: string]>("browser:element:picked"),
    searchMatched: noticeWithId<[point: { x: number; y: number }]>("browser:search:matched"),
    passwordMenuRequested: noticeWithId<[anchor: Rectangle]>("browser:password-menu:requested"),
  },
  local: {
    engineReply: local<[original: string | undefined, action?: string, values?: { name: string; uri: string }]>("browser:engine:reply"),
  },
  page: {
    pageCall: page<[id: number, method: keyof IPageApi, args: unknown[]]>("browser:page:call"),
    pageReplied: page<[id: number, ok: boolean, value: unknown]>("browser:page:replied"),
    appMessaged: page<[message: unknown]>("browser:app:messaged"),
    pickChanged: page<[rects: IPickRects]>("browser:pick:changed"),
    passwordSubmitted: page<[account: Account]>("browser:password:submitted"),
    passwordFieldChanged: page<[visible: boolean]>("browser:password-field:changed"),
    passwordMarkClicked: page<[mark: Rectangle]>("browser:password-mark:clicked"),
    passwordFilled: page<[field: "user" | "password"]>("browser:password:filled"),
  },
};
