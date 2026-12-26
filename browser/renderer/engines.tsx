import React from "react";
import { ActionIcon } from "@mantine/core";

import { appEvents, browserEvents } from "envim/shared/common/events";
import { IFormRequest, schema } from "envim/shared/common/schema";

import { Emit } from "envim/shared/renderer/emit";
import { useApp } from "envim/shared/renderer/appcontext";
import { uiIcons } from "envim/shared/renderer/icons";
import { MenuComponent, MenuItemComponent, TreeMenuItemsComponent } from "envim/shared/renderer/menu";

export function useSearchEngines() {
  const { setting: { searchengines: engines }, updateApp } = useApp();

  function save(update: (current: typeof engines) => typeof engines) {
    updateApp(app => ({ ...app, setting: { ...app.setting, searchengines: update(app.setting.searchengines) } }));
  }

  return { engines, save };
}

interface Props extends ReturnType<typeof useSearchEngines> {
  url: string;
  onNavigate: (uri: string) => void;
  onFocusAddress: () => void;
}

export function SearchEngineMenuComponent({ url, engines, save, onNavigate, onFocusAddress }: Props) {
  const icon = engines.some(({ uri }) => uri === url)
    ? { font: "", color: "blue" }
    : { font: "", color: "gray" };

  React.useEffect(() => {
    Emit.on(browserEvents.local.engineReply, onBrowserEngineReply);
    return () => Emit.off(browserEvents.local.engineReply, onBrowserEngineReply);
  }, []);

  function onBrowserEngineReply(original: string | undefined, action?: string, values?: { name: string; uri: string }) {
    if (action !== "delete" && (action !== "save" || !values)) return;

    save(current => {
      const others = current.filter(engine => ![original, values?.name].includes(engine.name) && engine.uri !== values?.uri);
      const selected = !!values?.uri.includes("${query}");
      const next = action === "save" && values
        ? [...others.map(engine => ({ ...engine, selected: engine.selected && !selected })), { name: values.name, uri: values.uri, selected }]
        : others;
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  function openEngineForm(e: React.MouseEvent, engine?: typeof engines[number]) {
    e.stopPropagation();

    Emit.share(appEvents.notice.formRequested, {
      title: `${uiIcons.search} Search engine`,
      schema: schema.object({ name: schema.string("Name"), uri: schema.string("URI", { description: "Use ${query} for the search terms" }) }, ["name", "uri"]),
      values: engine ?? { name: "", uri: url },
      actions: [
        { action: "save", name: "Save", color: "blue", font: uiIcons.save, submit: true },
        ...(engine ? [{ action: "delete", name: "Delete", color: "red", font: uiIcons.close }] : []),
      ],
      reply: { event: browserEvents.local.engineReply, via: "share", args: [engine?.name] },
    } satisfies IFormRequest);
  }

  function renderEngine(engine: typeof engines[number], label: string) {
    return (
      <MenuItemComponent key={engine.name} active={engine.selected}
        rightSection={<ActionIcon title="Edit" onClick={e => openEngineForm(e, engine)}><i>{uiIcons.edit}</i></ActionIcon>}
        onClick={event => {
        if (engine.uri.includes("${query}")) {
          save(current => current.map(item => ({ ...item, selected: item.name === engine.name })));
          onFocusAddress();
        } else if (event.ctrlKey || event.metaKey) {
          void Emit.send(browserEvents.request.tabOpen, engine.uri);
        } else onNavigate(engine.uri);
      }}>
        {label}
      </MenuItemComponent>
    );
  }

  return (
    <MenuComponent label={() => <ActionIcon color={icon.color}><i>{icon.font}</i></ActionIcon>}>
      {query => <>
        <TreeMenuItemsComponent items={engines} query={query} text={({ uri }) => uri} active={({ selected }) => selected} render={renderEngine} />
        <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} onClick={e => openEngineForm(e)}>Add</MenuItemComponent>
      </>}
    </MenuComponent>
  );
}
