import React from "react";

export interface SearchState {
  search: { query: string; highlight: boolean; active: number; ranges: Range[] };
}

/** Marks the matches in the message list, and moves to the active one. */
export function useSearch<S extends SearchState>(state: S, scroll: React.RefObject<HTMLElement | null>,
  setState: React.Dispatch<React.SetStateAction<S>>) {
  React.useEffect(() => {
    CSS.highlights.delete("search-all");
    CSS.highlights.delete("search-active");

    const container = scroll.current?.parentElement;

    if (!state.search.highlight || !container) return;

    const ranges: Range[] = [];

    if (state.search.query) {
      const regex = new RegExp(state.search.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
        acceptNode: node => getComputedStyle(node.parentElement as HTMLElement).userSelect === "none"
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
      });
      let node: Text | null;

      while ((node = walker.nextNode() as Text | null)) {
        for (const match of node.data.matchAll(regex)) {
          const range = new Range();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          ranges.push(range);
        }
      }
    }

    const active = ranges.length ? ((state.search.active % ranges.length) + ranges.length) % ranges.length : 0;
    const range = ranges[active];

    setState(state => ({ ...state, search: { ...state.search, ranges, active } }));

    if (range) {
      CSS.highlights.set("search-all", new Highlight(...ranges));
      CSS.highlights.set("search-active", new Highlight(range));

      const element = range.startContainer.parentElement as HTMLElement;
      const target = element.closest<HTMLElement>("p, pre, li, td, th, h1, h2, h3, h4, h5, h6") || element;

      target.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      target.animate([{ backgroundColor: "var(--mantine-color-orange-light)" }, {}], { duration: 1200, easing: "ease-out" });
    }
  }, [state.search.query, state.search.active, state.search.highlight]);
}
