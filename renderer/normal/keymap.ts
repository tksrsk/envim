export type Action = "move" | "hints" | "click" | "scroll" | "edge" | "input" | "escape" | "search" | "find" | "close" |
  "submit" | "address" | "zoom" | "history" | "reload" | "pick";

const plain: Record<string, Action> = {
  h: "move", j: "move", k: "move", l: "move", "0": "move", $: "move", H: "move", M: "move", L: "move", b: "move", w: "move",
  f: "hints", Enter: "click", g: "edge", G: "edge", Escape: "escape", "/": "search", n: "find", N: "find", q: "close",
  ":": "address", "-": "zoom", "+": "zoom", v: "pick",
};
// Ctrl and Cmd are the same. Ctrl+; arrives here only while normal mode has nothing open.
const modified: Record<string, Action> = {
  h: "scroll", j: "scroll", k: "scroll", l: "scroll", u: "scroll", d: "scroll",
  o: "history", i: "history", r: "reload", ";": "input", Enter: "submit",
};
const once: Action[] = ["click", "hints", "pick", "input"];

/** undefined: not mapped. null: mapped, but a held key does nothing. */
export function keyAction({ key, code, ctrlKey, metaKey, repeat }: KeyboardEvent): Action | null | undefined {
  const map = ctrlKey || metaKey ? modified : plain;
  const name = map === modified && code === "Semicolon" ? ";" : key;
  const action = Object.hasOwn(map, name) ? map[name] : undefined;
  return action && repeat && once.includes(action) ? null : action;
}
