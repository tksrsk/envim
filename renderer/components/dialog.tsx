import React from "react";
import { Modal, type ModalProps } from "@mantine/core";
import { useFocus } from "renderer/context/focus";
import { trackMenu } from "renderer/components/menu";

export function Dialog({ children, opened, ...props }: ModalProps) {
  const register = useFocus().layers?.setDialogs;
  const mount = React.useCallback((slot: HTMLDivElement | null) => {
    if (!slot || !opened) return;
    const dialog = slot.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const untrack = trackMenu(dialog);
    register?.(stack => [...stack, slot]);
    document.dispatchEvent(new Event("envim:dialog-change"));
    return () => {
      untrack?.();
      register?.(stack => stack.filter(item => item !== slot));
      document.dispatchEvent(new Event("envim:dialog-change"));
    };
  }, [register, opened]);

  return (
    <Modal {...props} opened={opened} returnFocus={false}>
      <div ref={mount} data-envim-dialog={opened || undefined} style={{ display: "contents" }} />
      {children}
    </Modal>
  );
}
