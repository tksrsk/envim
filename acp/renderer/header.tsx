import { ActionIcon, Button, Group, Menu, Text } from "@mantine/core";

import { acpEvents, appEvents } from "envim/shared/common/events";
import { IAcpRegistryAgent, IAcpSession, IAcpStatus } from "envim/shared/common/types/acp";

import { useApp } from "envim/shared/renderer/appcontext";
import { uiIcons } from "envim/shared/renderer/icons";
import { useWorkspace } from "envim/shared/renderer/workspace";

import { MenuComponent, SubMenuComponent, MenuItemComponent, TreeMenuItemsComponent } from "envim/shared/renderer/menu";
import { AgentIconComponent } from "envim/acp/renderer/message";
import { SessionMenuComponent } from "envim/acp/renderer/sessionmenu";
import { SettingKey, settingForm } from "envim/acp/renderer/settingform";
import { isAuthenticating, isBusy, isConnected } from "envim/acp/renderer/status";

interface Props {
  status: IAcpStatus;
  session: IAcpSession | null;
  sessions: IAcpSession[];
  onAgentStart: (agent: IAcpRegistryAgent) => void;
  onSearch: () => void;
}

export function HeaderComponent({ status, session, sessions, onAgentStart, onSearch }: Props) {
  const { setting: { acp }, acp: { registry }, updateApp } = useApp();
  const { emit } = useWorkspace();
  const connected = isConnected(status);
  const protocol = acp.protocol ?? "v1";

  function openSettingForm(key: SettingKey, index?: number, kind?: "stdio" | "http") {
    emit.share(appEvents.local.workspaceFormRequested, settingForm(acp, key, index, kind));
  }

  function onAcpAgentStop() {
    emit.send(acpEvents.request.agentStop);
  }

  function onAcpAuthLogout() {
    emit.send(acpEvents.request.authLogout);
  }

  function onAcpFollowToggle() {
    emit.send(acpEvents.request.followToggle);
  }

  function renderRegistryAgent({ name, agent, custom }: { name: string; agent: IAcpRegistryAgent; custom?: boolean }, label: string) {
    return (
      <MenuItemComponent key={`${custom ? "custom" : "registry"}:${name}`} title={agent.description || undefined}
        onClick={() => custom ? openSettingForm("customs", acp.customs.findIndex(custom => custom === agent)) : onAgentStart(agent)}
        leftSection={<AgentIconComponent icon={agent.icon} />}
      >
        {label}
      </MenuItemComponent>
    );
  }

  return (
    <Group gap={4} wrap="nowrap">
      {connected && status.agent
        ? <Group gap={4} wrap="nowrap" px={4} miw={0} maw="35%"><AgentIconComponent icon={status.agent.icon} /><Text component="span" inherit truncate>{status.agent.name}</Text></Group>
        : connected || isBusy(status)
          ? <Text size="xs" c="dimmed" px={4}>No agent</Text>
          : (
            <MenuComponent label={() => <Button variant="subtle" color="gray" size="compact-xs" fw={500} title="Start agent" rightSection={<span aria-hidden="true">▾</span>}>No agent</Button>}>
              {query => <>
                <TreeMenuItemsComponent query={query} text={({ agent }) => agent.description || ""} render={renderRegistryAgent}
                  items={[...(registry ?? []).map(agent => ({ name: agent.name, agent })), ...acp.customs.map(agent => ({ name: agent.name, agent, custom: true }))]} />
                <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} onClick={() => openSettingForm("customs")}>Add</MenuItemComponent>
              </>}
            </MenuComponent>
          )}
      {connected ? (
        <SessionMenuComponent capabilities={status.initialize?.agentCapabilities?.sessionCapabilities} sessionId={status.sessionId} session={session} sessions={sessions} />
      ) : <div className="space" />}
      {connected && <ActionIcon color={status.follow !== undefined ? "yellow" : "gray"} title="Follow" onClick={onAcpFollowToggle}><i>{status.follow !== undefined ? "󰈈" : "󰈉"}</i></ActionIcon>}
      <MenuComponent label={() => <ActionIcon data-hint-key="l" title="Settings" aria-label="Settings"><i>{uiIcons.settings}</i></ActionIcon>}>
        {session && <>
          <MenuItemComponent leftSection={<i>{uiIcons.search}</i>} rightSection={<Text size="xs" c="dimmed">/</Text>} onClick={onSearch}>Search messages</MenuItemComponent>
          <Menu.Divider />
        </>}
        <SubMenuComponent label="ACP protocol">
          {(["v1", "v2-preview"] as const).map(version => (
            <MenuItemComponent key={version} leftSection={protocol === version ? "✓" : undefined}
              onClick={() => updateApp(app => ({ ...app, setting: {
                ...app.setting, acp: { ...app.setting.acp, protocol: version },
              } }))}
            >{version === "v1" ? "v1" : "Prefer v2 Preview"}</MenuItemComponent>
          ))}
        </SubMenuComponent>
        <SubMenuComponent label="MCP servers" leftSection={<i>{uiIcons.mcp}</i>}>
          {acp.mcpServers.map((mcp, i) => (
            <MenuItemComponent key={i} onClick={() => openSettingForm("mcpServers", i, "url" in mcp.server ? "http" : "stdio")}
              style={mcp.enabled ? undefined : { opacity: .5 }}
            >
              {mcp.server.name}
            </MenuItemComponent>
          ))}
          <SubMenuComponent label="Add" leftSection={<i>{uiIcons.add}</i>}>
            <MenuItemComponent onClick={() => openSettingForm("mcpServers", undefined, "stdio")}>stdio</MenuItemComponent>
            <MenuItemComponent onClick={() => openSettingForm("mcpServers", undefined, "http")}>HTTP</MenuItemComponent>
          </SubMenuComponent>
        </SubMenuComponent>
        {connected && status.authStatus?.accounts?.filter(account => account.active !== false).map((account, i) => (
          <Menu.Label key={i}>{[account.label, account.name || account.email, account.organization].filter(Boolean).join(" · ")}</Menu.Label>
        ))}
        {connected && status.initialize?.agentCapabilities?.auth?.logout && <MenuItemComponent leftSection={<i>󰍃</i>} onClick={onAcpAuthLogout}>Logout</MenuItemComponent>}
        {(connected || isAuthenticating(status)) && <>
          <Menu.Divider />
          <MenuItemComponent color="red" leftSection={<i>{uiIcons.quit}</i>} onClick={onAcpAgentStop}>Stop agent</MenuItemComponent>
        </>}
      </MenuComponent>
    </Group>
  );
}
