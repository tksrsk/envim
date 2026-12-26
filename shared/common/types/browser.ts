export interface IBrowserViewport {
  device?: string;
  style: { width: number; height: number };
}

export interface IBrowserTab {
  id: number;
  favicon?: string;
  focused: boolean;
  url: string;
  title: string;
  loading: boolean;
  zoom: number;
  search?: string;
  viewport?: IBrowserViewport;
}

export interface IBrowserGroup {
  id: string;
  name?: string;
  tabs: IBrowserTab[];
  focus?: number;
  active?: number;
  sessionId?: string;
}

export interface IBrowserPassword {
  host: string;
  user: string;
}

export type IBrowserDropSide = "before" | "after" | "join";

export interface IBrowserState {
  selected?: number;
  groups: IBrowserGroup[];
}

type BrowserPoint = { x: number; y: number };
type BrowserRectangle = BrowserPoint & { width: number; height: number };

export type IBrowserTabCommand =
  | [action: "picking", enabled: boolean]
  | [action: "back" | "forward" | "reload" | "stop" | "stop-find" | "send-escape" | "devtools"]
  | [action: "navigate", url: string]
  | [action: "find", text: string, forward?: boolean, origin?: BrowserPoint]
  | [action: "zoom", step: number]
  | [action: "viewport", device: string | null]
  | [action: "cursor", point: BrowserPoint]
  | [action: "capture", bounds?: BrowserRectangle]
  | [action: "cursor-hints", request: string | true | null]
  | [action: "cursor-click", point: BrowserPoint & { enter?: boolean }]
  | [action: "scroll", scroll: { direction: "h" | "j" | "k" | "l" | "u" | "d"; point: BrowserPoint }]
  | [action: "scroll-edge", scroll: { edge: "top" | "bottom"; point: BrowserPoint }];
