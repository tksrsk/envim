import React from "react";

import { useApp } from "envim/shared/renderer/appcontext";
import { useWorkspace } from "envim/shared/renderer/workspace";
import { Highlights } from "envim/neovim/renderer/highlight";
import { Canvas } from "envim/neovim/renderer/canvas";

interface NeovimWorkspaceContextType {
  highlights: Highlights;
  canvas: Canvas;
}

const NeovimWorkspaceContext = React.createContext<NeovimWorkspaceContextType | null>(null);

export const NeovimWorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { setting: { opacity, options } } = useApp();
  const [highlights] = React.useState(() => new Highlights(opacity, options.ext_multigrid));

  const canvas = React.useMemo(() => new Canvas(highlights), [highlights]);

  return (
    <NeovimWorkspaceContext.Provider value={{ highlights, canvas }}>
      {children}
    </NeovimWorkspaceContext.Provider>
  );
};

export function useNeovimWorkspace() {
  const workspace = useWorkspace();
  const ctx = React.useContext(NeovimWorkspaceContext);

  if (!ctx) {
    throw new Error("useNeovimWorkspace must be used inside NeovimWorkspaceProvider");
  }

  return { ...workspace, ...ctx };
}
