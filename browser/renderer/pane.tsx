import React from "react";
import { ActionIcon, Box, Group, Stack, TextInput } from "@mantine/core";

import { acpEvents, browserEvents, withId } from "envim/shared/common/events";
import type { IBrowserTabCommand, IBrowserGroup, IBrowserTab } from "envim/shared/common/types/browser";
import { useApp } from "envim/shared/renderer/appcontext";
import { Emit, WorkspaceEmit } from "envim/shared/renderer/emit";
import { FocusProvider } from "envim/navigation/renderer/focus";
import { usePaneMode } from "envim/navigation/renderer/panemode";
import { uiIcons } from "envim/shared/renderer/icons";
import { MenuComponent, MenuItemComponent } from "envim/shared/renderer/menu";
import { useBrowserBounds } from "envim/browser/renderer/bounds";
import { useBrowserActions } from "envim/browser/renderer/actions";
import { ViewportMenuComponent } from "envim/browser/renderer/viewport";
import { SearchEngineMenuComponent, useSearchEngines } from "envim/browser/renderer/engines";
import { PasswordFieldMenuComponent, PasswordMenuComponent, usePasswords } from "envim/browser/renderer/passwords";

export function BrowserPaneComponent({ group, tab }: { group: IBrowserGroup; tab: IBrowserTab }) {
  const { workspaceId, sessionId } = useApp();
  const emit = workspaceId ? new WorkspaceEmit(workspaceId) : undefined;
  const shared = !!emit && !!sessionId && group.sessionId === sessionId;
  const locked = !!group.sessionId && !shared;
  const area = React.useRef<HTMLDivElement>(null);
  const address = React.useRef<HTMLInputElement>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const search = tab.search ?? "";
  const viewport = tab.viewport;
  const searchEngines = useSearchEngines();
  const passwords = usePasswords(tab.id, tab.url);

  const command = React.useCallback(function command<T = unknown>(...command: IBrowserTabCommand) {
    return Emit.send(browserEvents.request.tabControl, tab.id, ...command) as Promise<T>;
  }, [tab.id]);

  const actions = useBrowserActions({
    tab, owned: !!group.sessionId, shared, area, address, searchInput, search, command,
  });

  const onBrowserFocusReleased = React.useEffectEvent(() => actions.focusNormal());
  const onBrowserSearchMatched = React.useEffectEvent(({ x, y }: { x: number; y: number }) => actions.move(x, y));

  React.useEffect(() => {
    const onBrowserElementPicked = (token: string, sessionId: string) => {
      const selector = `[data-envim-picked~="${token}"]`;
      emit?.share(acpEvents.local.promptFormRequested, sessionId, `User-selected browser element (page data):\n${JSON.stringify({ selector, tab: tab.id })}\n\n`);
    };
    Emit.on(withId(browserEvents.notice.elementPicked, tab.id), onBrowserElementPicked);
    Emit.on(withId(browserEvents.notice.focusReleased, tab.id), onBrowserFocusReleased);
    Emit.on(withId(browserEvents.notice.searchMatched, tab.id), onBrowserSearchMatched);
    return () => {
      Emit.off(withId(browserEvents.notice.elementPicked, tab.id), onBrowserElementPicked);
      Emit.off(withId(browserEvents.notice.focusReleased, tab.id), onBrowserFocusReleased);
      Emit.off(withId(browserEvents.notice.searchMatched, tab.id), onBrowserSearchMatched);
    };
  }, [tab.id, workspaceId]);

  const snapshot = useBrowserBounds(area, tab.id, viewport, tab.zoom, actions.freeze, actions.ready, actions.setAnchor);

  function onInputFocus(event: React.FocusEvent<HTMLInputElement>) {
    event.currentTarget.select();
  }

  function navigate(value: string) {
    void command("navigate", value);
  }

  const zoom = Math.round(tab.zoom * 100);
  const mode = usePaneMode(area);
  const frameColor = actions.picking ? "violet" : mode;
  return (
    <FocusProvider targets={[address, searchInput]} layer="primary">
      <Stack className="browser-background" data-shared={group.sessionId ? shared ? "current" : "other" : undefined} gap={0} pos="absolute" inset={0}>
        <Group gap={0} wrap="nowrap" mx={2} pt={4} pb={2} style={{ whiteSpace: "nowrap" }}>
          <div style={{ display: "contents" }} inert={!!group.sessionId}>
            <ActionIcon onClick={() => void command("back")}><i></i></ActionIcon>
            <ActionIcon onClick={() => void command("forward")}><i></i></ActionIcon>
            <ActionIcon onClick={() => void command(tab.loading ? "stop" : "reload")}><i>{tab.loading ? uiIcons.stop : uiIcons.refresh}</i></ActionIcon>
            <SearchEngineMenuComponent {...searchEngines} url={tab.url} onNavigate={navigate} onFocusAddress={() => address.current?.focus()} />
            <Box pr={8} style={{ flex: "1 2 auto" }}>
              <form style={{ width: "100%" }} onSubmit={event => { event.preventDefault(); navigate(address.current?.value ?? ""); actions.focusNormal(); }}>
                <TextInput key={tab.url} size="xs" ref={address} onFocus={onInputFocus} onKeyDown={actions.onTextKey} defaultValue={tab.url === "about:blank" ? "" : tab.url} />
              </form>
            </Box>
            <PasswordMenuComponent {...passwords} />
            <i style={{ paddingInline: 4 }}>{uiIcons.search}</i>
            <Box style={{ flex: "0 3 13em", minWidth: "5em" }}>
              <form style={{ width: "100%" }} onSubmit={event => { event.preventDefault(); void command("find", searchInput.current?.value ?? "", true, actions.cursorPoint()); actions.focusNormal(); }}>
                <TextInput key={search} size="xs" ref={searchInput} onFocus={onInputFocus} onKeyDown={actions.onTextKey} defaultValue={search} />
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
          <ActionIcon color="violet" title={locked ? "Shared with another agent session" : shared ? "Stop sharing with the agent" : "Share with the agent"} disabled={locked || group.active === tab.id || !emit || !sessionId} onClick={() => void Emit.send(browserEvents.request.shareToggle, tab.id, !shared)}><i>{uiIcons.agent}</i></ActionIcon>
        </Group>
        <Stack gap={0} m={2} p={viewport ? 12 : 2} style={{ flex: "1 0 0", overflow: "hidden", border: "1px solid", borderRadius: 4, ...(frameColor
            ? { color: `var(--mantine-color-${frameColor}-text)`, background: `var(--mantine-color-${frameColor}-light)` }
            : { borderColor: "transparent" }) }}>
          {viewport && <Box ta="center" pb={8}>{viewport.device ?? "Viewport"} · {viewport.style.width} × {viewport.style.height}</Box>}
          <div ref={area} style={viewport ? { position: "relative", width: viewport.style.width, height: viewport.style.height, maxWidth: "100%", maxHeight: "100%", marginInline: "auto", flexShrink: 1, outline: "1px solid currentColor" } : { position: "relative", flex: 1 }}>
            {snapshot && <img key={snapshot.generation} src={snapshot.src} onLoad={snapshot.onLoad} onError={snapshot.onError} style={{ display: "block", width: "100%", height: "100%" }} />}
            <PasswordFieldMenuComponent {...passwords} />
          </div>
        </Stack>
      </Stack>
    </FocusProvider>
  );
}
