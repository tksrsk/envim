export interface IWindow {
  gid: number;
  revision: number;
  winid: number;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  focusable: boolean;
  focus: boolean;
  shadow: boolean;
  type: "normal" | "floating" | "external";
  status: "show" | "hide" | "delete";
}

export interface ICell {
  row: number;
  col: number;
  text: string;
  hl: string;
  width: number;
}

export interface IScroll {
  x: number;
  y: number;
  width: number;
  height: number;
  rows: number;
  cols: number;
}

export interface IHighlight {
  foreground?: number;
  background?: number;
  special?: number;
  reverse?: boolean;
  italic?: boolean;
  bold?: boolean;
  strikethrough?: boolean;
  underline?: boolean;
  underdouble?: boolean;
  undercurl?: boolean;
  underdotted?: boolean;
  underdashed?: boolean;
  altfont?: boolean;
  blend?: number;
  url?: string;
}

export interface ITab {
  tabId: number;
  name: string;
  buffer: number;
  active: boolean;
}

export interface IBuffer {
  name: string;
  buffer: number;
  active: boolean;
}

export interface IMessage {
  id?: number | string;
  kind: string;
  append?: boolean;
  contents: { hl: string, content: string }[];
}

export interface IMode {
  cursor_shape: "block" | "horizontal" | "vertical";
  cell_percentage: number;
  attr_id: string;
  name: string;
  short_name: string;
}

export interface IMenu {
  name: string;
  active: boolean;
  hidden: boolean;
  mappings: { [k: string]: { enabled: boolean; rhs: string; } };
  submenus?: IMenu[];
}
