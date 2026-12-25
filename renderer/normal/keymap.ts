export type Action = "move" | "hints" | "click" | "scroll" | "edge" | "escape" | "search" | "find" | "close" |
  "address" | "zoom" | "history" | "reload" | "pick";

const plain: Record<string, Action> = {
  h: "move", j: "move", k: "move", l: "move", "0": "move", $: "move", H: "move", M: "move", L: "move", b: "move", w: "move",
  f: "hints", Enter: "click", g: "edge", G: "edge", Escape: "escape", "/": "search", n: "find", N: "find", q: "close",
  ":": "address", "-": "zoom", "+": "zoom", v: "pick",
};
// Ctrl and Cmd are the same.
const modified: Record<string, Action> = {
  h: "scroll", j: "scroll", k: "scroll", l: "scroll", u: "scroll", d: "scroll",
  o: "history", i: "history", r: "reload",
};
const once: Action[] = ["click", "hints", "pick"];

/** undefined: not mapped. null: mapped, but a held key does nothing. */
export function keyAction({ key, ctrlKey, metaKey, repeat }: KeyboardEvent): Action | null | undefined {
  const map = ctrlKey || metaKey ? modified : plain;
  const action = Object.hasOwn(map, key) ? map[key] : undefined;
  return action && repeat && once.includes(action) ? null : action;
}
