import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { acpEvents } from "envim/shared/common/events";
import { ISetting } from "envim/shared/common/setting";
import { IFormRequest, schema } from "envim/shared/common/schema";

import { uiIcons } from "envim/shared/renderer/icons";

export type SettingKey = "customs" | "mcpServers";
export type SettingItem = ISetting["acp"][SettingKey][number];

export function settingForm(acp: ISetting["acp"], key: SettingKey, index?: number, kind: "stdio" | "http" = "stdio") {
  const pairs = (title: string) => schema.array(title, schema.object({ name: schema.string("Name"), value: schema.string("Value") }, ["name", "value"]));
  const server = kind === "http"
    ? schema.object({ type: { const: "http" }, name: schema.string("Name"), url: schema.string("URL"), headers: pairs("Headers") }, ["name", "url"])
    : schema.object({
      name: schema.string("Name"), command: schema.string("Command"), args: schema.array("Arguments", schema.string("Argument")), env: pairs("Environment"),
    }, ["name", "command"]);
  const [title, form, name] = key === "customs"
    ? [`${uiIcons.agent} Custom agent`, schema.object({
      name: schema.string("Name"),
      package: schema.object({
        command: schema.array("Command", schema.string("Argument"), { description: "Executable followed by its arguments", default: [""] }),
        env: schema.record("Environment", schema.string("Value")),
      }),
    }, ["name"]), "Save & Start"]
    : [`${uiIcons.mcp} MCP server (${kind})`, schema.object({ enabled: schema.boolean("Enabled", true), server }), "Save"];

  return {
    title, schema: form, values: index === undefined ? undefined : acp[key][index],
    actions: [
      { action: "save", name, color: "green", font: uiIcons.save, submit: true },
      ...(index === undefined ? [] : [{ action: "delete", name: "Delete", color: "red", font: uiIcons.close }]),
    ],
    reply: { event: acpEvents.local.settingReply, via: "share", args: [key, index] },
  } satisfies IFormRequest;
}

/** The setting with the item saved at the index, added without an index, or deleted. */
export function changeSettingItem(setting: ISetting, key: SettingKey, index: number | undefined, item?: SettingItem): ISetting {
  const items: SettingItem[] = setting.acp[key];
  const next = items.toSpliced(index ?? items.length, index === undefined ? 0 : 1, ...(item ? [item] : []));
  return { ...setting, acp: { ...setting.acp, [key]: next } };
}

/** The form for an agent that reads its credentials from the environment. Other methods need no input. */
export function authForm(method: AcpSDK.AuthMethod) {
  const { type, vars = [], link } = method as { type?: string; link?: string; vars?: { name: string; label?: string; secret?: boolean; optional?: boolean }[] };

  if (type !== "env_var") return;

  return {
    title: `󰌆 ${method.name}`, message: [method.description, link].filter(Boolean).join("\n"),
    schema: schema.object(
      Object.fromEntries(vars.map(({ name, label, secret }) => [name, schema.string(label || name, secret === false ? undefined : { format: "password" })])),
      vars.filter(({ optional }) => !optional).map(({ name }) => name),
    ),
    actions: [{ action: "authenticate", name: "Authenticate", color: "cyan", font: "󰌆", submit: true }],
    reply: { event: acpEvents.request.authAuthenticate, via: "send", args: [method.id] },
  } satisfies IFormRequest;
}
