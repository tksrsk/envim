export type IOverlayRect = { x: number; y: number; width: number; height: number };
export type IOverlayHint = { x: number; y: number; label: string };
export interface IPickRects {
  hover: IOverlayRect | null;
  selected: IOverlayRect | null;
}
export interface IOverlayState {
  pick: (IPickRects & { area: IOverlayRect; zoom: number }) | null;
  cursor: IOverlayRect | null;
  selection?: IOverlayRect | null;
  hints: IOverlayHint[];
  zoom: number;
}

export const cursorStyle = {
  background: "#40c05755",
  boxShadow: "0 0 2px 2px rgba(0, 0, 0, 0.2)",
  transition: "transform 100ms linear, width 100ms linear, height 100ms linear",
};
