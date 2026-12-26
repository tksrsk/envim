import React from "react";

import { WorkspaceEmit } from "envim/shared/renderer/emit";

interface WorkspaceContextType {
  active: boolean;
  emit: WorkspaceEmit;
}

const WorkspaceContext = React.createContext<WorkspaceContextType | null>(null);

export const WorkspaceProvider: React.FC<{ active: boolean; workspaceId: string; children: React.ReactNode }> = ({ active, workspaceId, children }) => {
  const emit = React.useMemo(() => new WorkspaceEmit(workspaceId), [workspaceId]);

  return (
    <WorkspaceContext.Provider value={{ active, emit }}>
      {children}
    </WorkspaceContext.Provider>
  );
};

export function useWorkspace() {
  const ctx = React.useContext(WorkspaceContext);

  if (!ctx) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider");
  }

  return ctx;
}
