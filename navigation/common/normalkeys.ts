type NormalInput = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"> &
  Partial<Pick<KeyboardEvent, "isComposing" | "keyCode" | "repeat">>;

export function composingKey(input: Pick<NormalInput, "key" | "isComposing" | "keyCode">) {
  return input.isComposing || input.key === "Process" || input.keyCode === 229;
}

export function normalShortcut(input: NormalInput) {
  if (!input.ctrlKey || input.shiftKey || input.altKey || input.metaKey || composingKey(input)) return;
  // On AZERTY the Semicolon position produces M. Keep Ctrl+M available to Neovim.
  const unidentified = !input.key || input.key === "Unidentified";
  if (input.key === ";" || (unidentified && input.code === "Semicolon")) return input.repeat ? "held" : "normal";
  return undefined;
}

export function normalInputState() {
  let composing = false;
  const held = new Set<string>();
  return {
    start() { composing = true; },
    end() { composing = false; },
    reset() { composing = false; held.clear(); },
    release(input: Pick<NormalInput, "code" | "key">) { held.delete(input.code || input.key); },
    protected(input: NormalInput) {
      const id = input.code || input.key;
      if (composing || composingKey(input)) {
        held.add(id);
        return true;
      }
      if (!input.repeat) held.delete(id);
      return held.has(id);
    },
  };
}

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

export function isEditable(element: Element | null) {
  return !!element?.matches("iframe, textarea:not([readonly]), select, [contenteditable]:not([contenteditable=false]), [aria-haspopup=listbox], " +
    "input:not([readonly], [type=button], [type=submit], [type=reset], [type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=image])");
}
