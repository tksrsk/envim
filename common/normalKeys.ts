type NormalInput = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">;

export function normalShortcut(input: NormalInput) {
  if (!input.ctrlKey || input.shiftKey || input.altKey || input.metaKey) return;
  if (input.code === "Semicolon" || input.key === ";") return "normal";
  if (input.code === "Space") return "hints";
  return undefined;
}

export function scrollDelta(key: string, height: number) {
  switch (key) {
    case "h": return { x: -100, y: 0 };
    case "l": return { x: 100, y: 0 };
    case "j": return { x: 0, y: 100 };
    case "k": return { x: 0, y: -100 };
    case "u": return { x: 0, y: -height };
    case "d": return { x: 0, y: height };
  }
  return undefined;
}
