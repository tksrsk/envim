let marker: HTMLDivElement | undefined;

export async function paintSelection(bounds: { x: number; y: number; width: number; height: number } | null, zoom: number, waitForPaint: boolean) {
  if (!bounds) {
    marker?.remove();
  } else {
    marker ??= document.createElement("div");
    const scale = zoom * (window.visualViewport?.scale || 1);
    Object.assign(marker.style, {
      position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none",
      transition: "transform 100ms linear, width 100ms linear, height 100ms linear",
      backdropFilter: "invert(1)", boxShadow: "0 0 2px 2px rgba(0, 0, 0, 0.2)",
      transform: `translate(${bounds.x / scale}px, ${bounds.y / scale}px)`,
      width: `${bounds.width / scale}px`, height: `${bounds.height / scale}px`,
    });
    if (!marker.isConnected) document.documentElement.append(marker);
  }
  if (waitForPaint && !document.hidden) {
    await new Promise<void>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      setTimeout(resolve, 150);
    });
  }
}
