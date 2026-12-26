import type { IOverlayHint, IOverlayState } from "envim/shared/common/overlay";

import { dom, page } from "envim/shared/common/events/define";

type Point = { x: number; y: number };

// The hints of a web page, offered by the browser pane that holds it.
export interface IPageHints {
  open: () => Promise<string[] | null>;
  input: (prefix: string | null) => Promise<Point | null>;
  click: (point: Point) => void;
}

export const navigationEvents = {
  page: {
    overlayUpdate: page<[patch: Partial<IOverlayState>]>("navigation:overlay:update"),
    overlayChanged: page<[state: IOverlayState]>("navigation:overlay:changed"),
    pageHintChanged: page<[hints: IOverlayHint[]]>("navigation:page-hint:changed"),
  },
  dom: {
    // A pane answers by filling `detail.page`.
    pageHintRequested: dom<[detail: { page?: IPageHints }]>("navigation:page-hint:requested"),
    hintRequested: dom("navigation:hint:requested"),
    hintTargeted: dom<[point: Point]>("navigation:hint:targeted"),
    hintDismissed: dom("navigation:hint:dismissed"),
  },
};
