type NormalInput = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">;

export function normalShortcut(input: NormalInput) {
  if (!input.ctrlKey || input.shiftKey || input.altKey || input.metaKey) return;
  return input.code === "Semicolon" || input.key === ";" ? "normal" : undefined;
}

/** size is the height of the scrolled target; only u / d depend on it. */
export function scrollDelta(key: string, size: number) {
  switch (key) {
    case "h": return { x: -100, y: 0 };
    case "l": return { x: 100, y: 0 };
    case "j": return { x: 0, y: 100 };
    case "k": return { x: 0, y: -100 };
    case "u": return { x: 0, y: -size / 2 };
    case "d": return { x: 0, y: size / 2 };
  }
  return undefined;
}

// Fields that keep the keyboard after a click.
export function isEditable(element: Element | null) {
  return !!element?.matches("iframe, textarea:not([readonly]), select, [contenteditable]:not([contenteditable=false]), [aria-haspopup=listbox], " +
    "input:not([readonly], [type=button], [type=submit], [type=reset], [type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=image])");
}
