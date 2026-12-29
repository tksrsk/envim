type Point = { x: number; y: number };

// The functions that the browser preload offers to the main process.
export interface IPageApi {
  elementHints(request: string | true | null, zoom: number): string[] | Point | null;
  placeCaret(cursor: Point, zoom: number): void;
  snapshotScroll(): void;
  scrolledSince(zoom: number): Promise<Point>;
  scrollEdge(edge: "top" | "bottom", point: Point, zoom: number): void;
  scrollSize(point: Point, direction: "u" | "d", zoom: number): number;
  armClick(): void;
  clickResult(): boolean | Promise<boolean>;
  pick(point: Point | null, token?: string, action?: "preview" | "confirm" | "hide"): boolean;
  fillPassword(account: { user: string; password: string }, force: boolean, submit: boolean): void;
  setPasswordCount(next: number): void;
  watchPasswordFields(): void;
  showApp(title: string, html: string): void;
  postApp(message: unknown): void;
}
