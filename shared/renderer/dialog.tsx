import React from "react";
import { Modal, type ModalProps } from "@mantine/core";
import { appEvents } from "envim/shared/common/events";
import { trackMenu } from "envim/shared/renderer/menu";
import { dispatchDomEvent } from "envim/shared/renderer/domevent";

// Takes the slot of each open dialog, topmost last, so that the normal mode can move into it.
export const DialogLayersContext = React.createContext<React.Dispatch<React.SetStateAction<HTMLElement[]>> | undefined>(undefined);

export function DialogComponent({ children, opened, ...props }: ModalProps) {
  const register = React.useContext(DialogLayersContext);
  const mount = React.useCallback((slot: HTMLDivElement | null) => {
    if (!slot || !opened) return;
    const dialog = slot.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const untrack = trackMenu(dialog);
    register?.(stack => [...stack, slot]);
    dispatchDomEvent(document, appEvents.dom.dialogChanged);
    return () => {
      untrack?.();
      register?.(stack => stack.filter(item => item !== slot));
      dispatchDomEvent(document, appEvents.dom.dialogChanged);
    };
  }, [register, opened]);

  return (
    <Modal {...props} opened={opened} returnFocus={false}>
      <div ref={mount} data-envim-dialog={opened || undefined} style={{ display: "contents" }} />
      {children}
    </Modal>
  );
}
