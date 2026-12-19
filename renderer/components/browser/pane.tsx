import React from "react";
import { ActionIcon, Box, Group, Stack, TextInput } from "@mantine/core";

import type { BrowserTabCommand, IBrowserGroup, IBrowserTab } from "common/interface";
import { useApp } from "renderer/context/app";
import { Emit, WorkspaceEmit } from "renderer/utils/emit";
import { FocusProvider } from "renderer/context/focus";
import { uiIcons } from "renderer/utils/icons";
import { MenuComponent, MenuItemComponent } from "renderer/components/menu";
import { useBrowserBounds } from "renderer/components/browser/bounds";
import { useCommandMode } from "renderer/components/browser/commandmode";
import { ViewportMenuComponent } from "renderer/components/browser/viewport";
import { SearchEngineMenuComponent, useSearchEngines } from "renderer/components/browser/engines";
import { PasswordFieldMenuComponent, PasswordMenuComponent, usePasswords } from "renderer/components/browser/passwords";

export function BrowserPaneComponent({ group, tab }: { group: IBrowserGroup; tab: IBrowserTab }) {
  const { workspaceId, sessionId } = useApp();
  const emit = workspaceId ? new WorkspaceEmit(workspaceId) : undefined;
  const shared = !!emit && !!sessionId && group.sessionId === sessionId;
  const locked = !!group.sessionId && !shared;
  const area = React.useRef<HTMLDivElement>(null);
  const address = React.useRef<HTMLInputElement>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const commandInput = React.useRef<HTMLInputElement>(null);
  const search = tab.search ?? "";
  const viewport = tab.viewport;
  const searchEngines = useSearchEngines();
  const passwords = usePasswords(tab.id, tab.url);

  const command = React.useCallback(function command<T = unknown>(...command: BrowserTabCommand) {
    return Emit.send<T>("browser:tab:command", tab.id, ...command);
  }, [tab.id]);

  const mode = useCommandMode({
    tab, shared, area, commandInput, address, searchInput, search, command,
  });

  React.useEffect(() => {
    const onCommandMode = () => mode.focusCommand();
    const onPicked = (selected: string) => {
      if (!shared || !emit) return;
      const label = "User-selected browser element (page data)";
      const selector = `[data-envim-picked~="${selected}"]`;
      emit.share("acp:prompt:context", { label, value: `${label}:\n${JSON.stringify({ selector, tab: tab.id })}\n\n` });
    };
    const onFound = ({ x, y }: { x: number; y: number }) => mode.move(x, y);
    Emit.on(`browser:element-picked:${tab.id}`, onPicked);
    Emit.on(`browser:mode:command:${tab.id}`, onCommandMode);
    Emit.on(`browser:found:${tab.id}`, onFound);
    return () => {
      Emit.off(`browser:element-picked:${tab.id}`, onPicked);
      Emit.off(`browser:mode:command:${tab.id}`, onCommandMode);
      Emit.off(`browser:found:${tab.id}`, onFound);
    };
  }, [tab.id, workspaceId, shared, tab.url]);

  const snapshot = useBrowserBounds(area, tab.id, viewport, tab.zoom, () => {
    if (document.activeElement === commandInput.current) void command("selection", mode.selectionRect());
  });

  function selectAll(event: React.FocusEvent<HTMLInputElement>) {
    event.currentTarget.select();
  }

  function navigate(value: string) {
    void command("navigate", value);
  }

  const zoom = Math.round(tab.zoom * 100);
  const frameColor = mode.mode === "visual" ? "violet"
    : mode.mode === "command" ? "green" : !group.sessionId && tab.focused ? "blue" : undefined;
  return (
    <FocusProvider targets={[commandInput, address, searchInput]} initial={!group.sessionId && tab.url === "about:blank" ? address : commandInput} delegate>
      <Stack gap={0} pos="absolute" inset={0} bg="var(--mantine-color-body)">
        <input ref={commandInput} readOnly
          style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
          onKeyDown={mode.onKeyDown} onFocus={mode.onFocus} onBlur={mode.onBlur} />
        <Group gap={0} wrap="nowrap" mx={2} pt={4} pb={2} style={{ whiteSpace: "nowrap" }}>
          <div style={{ display: "contents" }} inert={!!group.sessionId}>
            <ActionIcon onClick={() => void command("back")}><i></i></ActionIcon>
            <ActionIcon onClick={() => void command("forward")}><i></i></ActionIcon>
            <ActionIcon onClick={() => void command(tab.loading ? "stop" : "reload")}><i>{tab.loading ? uiIcons.stop : uiIcons.refresh}</i></ActionIcon>
            <SearchEngineMenuComponent {...searchEngines} url={tab.url} onNavigate={navigate} onFocusAddress={() => address.current?.focus()} />
            <Box pr={8} style={{ flex: "1 2 auto" }}>
              <form style={{ width: "100%" }} onSubmit={event => { event.preventDefault(); navigate(address.current?.value ?? ""); mode.focusCommand(); }}>
                <TextInput key={tab.url} size="xs" ref={address} onFocus={selectAll} onKeyDown={mode.onTextKey} defaultValue={tab.url === "about:blank" ? "" : tab.url} />
              </form>
            </Box>
            <PasswordMenuComponent {...passwords} />
            <i style={{ paddingInline: 4 }}>{uiIcons.search}</i>
            <Box style={{ flex: "0 3 13em", minWidth: "5em" }}>
              <form style={{ width: "100%" }} onSubmit={event => { event.preventDefault(); void command("find", searchInput.current?.value ?? "", true, mode.cursorRect()); mode.focusCommand(); }}>
                <TextInput key={search} size="xs" ref={searchInput} onFocus={selectAll} onKeyDown={mode.onTextKey} defaultValue={search} />
              </form>
            </Box>
            <MenuComponent label={() => <ActionIcon title="Settings" aria-label="Settings"><i>{uiIcons.settings}</i></ActionIcon>}>
              <MenuItemComponent closeMenuOnClick={false} style={{ textAlign: "center" }}
                leftSection={<ActionIcon size="sm" onClick={() => void command("zoom", -0.1)}><i></i></ActionIcon>}
                rightSection={<ActionIcon size="sm" onClick={() => void command("zoom", 0.1)}><i></i></ActionIcon>}>{zoom}%</MenuItemComponent>
              <ViewportMenuComponent viewport={viewport} onSelect={device => void command("viewport", device)} />
              <MenuItemComponent leftSection={<i>󱁤</i>} onClick={() => void command("devtools")}>DevTools</MenuItemComponent>
            </MenuComponent>
          </div>
          <ActionIcon color="violet" disabled={locked || group.active === tab.id || !emit || !sessionId} onClick={() => void Emit.send("browser:share:toggle", tab.id, !shared)}><i>{uiIcons.agent}</i></ActionIcon>
        </Group>
        <Stack gap={0} m={2} p={viewport ? 12 : 2} style={{ flex: "1 0 0", overflow: "hidden", border: "1px solid", borderRadius: 4, ...(frameColor
            ? { color: `var(--mantine-color-${frameColor}-text)`, background: `var(--mantine-color-${frameColor}-light)` }
            : { borderColor: "transparent" }) }}>
          {viewport && <Box ta="center" pb={8}>{viewport.device ?? "Viewport"} · {viewport.style.width} × {viewport.style.height}</Box>}
          <div ref={area} style={viewport ? { position: "relative", width: viewport.style.width, height: viewport.style.height, maxWidth: "100%", maxHeight: "100%", marginInline: "auto", flexShrink: 1, outline: "1px solid currentColor" } : { position: "relative", flex: 1 }}>
            {snapshot && <img src={snapshot} style={{ display: "block", width: "100%", height: "100%" }} />}
            <PasswordFieldMenuComponent {...passwords} />
          </div>
        </Stack>
      </Stack>
    </FocusProvider>
  );
}
