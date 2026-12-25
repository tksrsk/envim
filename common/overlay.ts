export type OverlayRect = { x: number; y: number; width: number; height: number };
export type OverlayHint = { x: number; y: number; label: string };
export interface PickRects {
  hover: OverlayRect | null;
  selected: OverlayRect | null;
}
export interface OverlayState {
  pick: (PickRects & { area: OverlayRect; zoom: number }) | null;
  cursor: OverlayRect | null;
  hints: OverlayHint[];
  zoom: number;
}

export const cursorStyle = {
  // Mantine green 6, matching the frame of the pane under the cursor.
  background: "#40c05755",
  boxShadow: "0 0 2px 2px rgba(0, 0, 0, 0.2)",
  transition: "transform 100ms linear, width 100ms linear, height 100ms linear",
};
