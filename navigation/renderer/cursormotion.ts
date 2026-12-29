interface Cell { x: number; y: number; width: number; height: number }

export function cursorMotion(key: string, { x, y, width, height }: Cell, right: number, bottom: number) {
  switch (key) {
    case "h": return { x: x - width, y };
    case "j": return { x, y: y + height };
    case "k": return { x, y: y - height };
    case "l": return { x: x + width, y };
    case "H": return { x, y: 0 };
    case "M": return { x, y: Math.floor(bottom / 2) };
    case "L": return { x, y: bottom };
    case "0": return { x: 0, y };
    case "$": return { x: right, y };
    case "b": return { x: x - width * 15, y };
    case "w": return { x: x + width * 15, y };
    default: return undefined;
  }
}

export function selectionRect(start: { x: number; y: number; line: boolean }, cell: Cell, width: number, height: number) {
  const x = start.line ? 0 : Math.min(start.x, cell.x);
  const y = Math.min(start.y, cell.y);
  return {
    x, y,
    width: start.line ? width : Math.min(width, Math.max(start.x, cell.x) + cell.width) - x,
    height: Math.min(height, Math.max(start.y, cell.y) + cell.height) - y,
  };
}
