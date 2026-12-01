import React from "react";

import { useWorkspace } from "renderer/context/workspace";
import { Emit } from "renderer/utils/emit";

export function useSurface(editorInput: React.RefObject<HTMLInputElement | null>, browserTabCount: number) {
  const { active } = useWorkspace();
  const [browser, setBrowser] = React.useState(false);
  const restoreEditorFocus = React.useRef(false);
  const previousTabs = React.useRef(browserTabCount);

  function focusEditor() {
    if (browser) {
      restoreEditorFocus.current = true;
      setBrowser(false);
    } else {
      editorInput.current?.focus();
    }
  }

  function toggle() {
    if (browser) {
      focusEditor();
      return;
    }
    if (!browserTabCount) void Emit.send("browser:open", "");
    setBrowser(true);
  }

  React.useEffect(() => {
    if (browser && previousTabs.current > 0 && browserTabCount === 0) focusEditor();
    previousTabs.current = browserTabCount;
  }, [browserTabCount]);

  React.useLayoutEffect(() => {
    if (browser || !active || !restoreEditorFocus.current) return;
    restoreEditorFocus.current = false;
    editorInput.current?.focus();
  }, [active, browser]);

  React.useEffect(() => {
    if (!active) return;
    const open = () => setBrowser(true);
    Emit.on("browser:surface:show", open);
    return () => Emit.off("browser:surface:show", open);
  }, [active]);

  return { browser, toggle, focusEditor };
}
