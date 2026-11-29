import type { CallToolResult } from "@modelcontextprotocol/client";

export interface SnapshotViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SnapshotNode {
  role: string;
  box?: SnapshotViewport;
  children?: (SnapshotNode | string)[];
  url?: string;
  placeholder?: string;
}

const { iso } = require("playwright-core/lib/coreBundle") as {
  iso: { renderAriaSnapshotAsYaml: (tree: SnapshotNode[]) => string };
};

function intersects(box: SnapshotViewport | undefined, viewport: SnapshotViewport): boolean {
  return !!box && box.width > 0 && box.height > 0 &&
    box.x < viewport.x + viewport.width && box.x + box.width > viewport.x &&
    box.y < viewport.y + viewport.height && box.y + box.height > viewport.y;
}

function filterNode(node: SnapshotNode, viewport: SnapshotViewport, includeBoxes: boolean): SnapshotNode[] {
  const { box, children, url, placeholder, ...attributes } = node;
  const visible = intersects(box, viewport);
  const filtered = (children ?? []).flatMap<SnapshotNode | string>(child =>
    typeof child === "string" ? (visible ? [child] : []) : filterNode(child, viewport, includeBoxes));
  if (!visible && !filtered.length) return [];
  return [{
    ...attributes,
    box: includeBoxes ? box : undefined,
    children: filtered.length ? filtered : undefined,
    url: visible ? url : undefined,
    placeholder: visible ? placeholder : undefined,
  }];
}

const sectionTitles: Record<string, string> = {
  "open tabs": "Open tabs",
  page: "Page",
  "modal state": "Modal state",
  events: "Events",
  paused: "Paused",
};

export function snapshotWithinViewport(result: CallToolResult, viewport: SnapshotViewport, includeBoxes: boolean): CallToolResult {
  const [first, ...attachments] = result.content;
  if (first?.type !== "text") return result;

  if (result.isError && first.text.startsWith("### Error")) return result;
  const sections: Record<string, unknown> = JSON.parse(first.text);

  const content = Object.entries(sections).flatMap(([key, value]) => {
    if (key === "snapshot" && Array.isArray(value)) {
      const tree = (value as SnapshotNode[]).flatMap(node => filterNode(node, viewport, includeBoxes));
      return [
        "### Viewport snapshot",
        "Shows elements whose bounds intersect the current viewport and their ancestors. Clipped or covered elements may be included.",
        "Scroll and take another viewport snapshot, or use mode full to inspect the page beyond the viewport.",
        "```yaml", iso.renderAriaSnapshotAsYaml(tree) || "# No elements intersect the current viewport.", "```",
      ].join("\n");
    }
    const title = key === "error" ? "Error" : sectionTitles[key];
    return title && typeof value === "string" ? [`### ${title}\n${value}`] : [];
  });
  return { ...result, content: [{ ...first, text: content.join("\n") }, ...attachments] };
}
