import React from "react";
import { Menu, UnstyledButton } from "@mantine/core";
import { appEvents, navigationEvents } from "envim/shared/common/events";
import { fuzzySearch } from "envim/shared/renderer/fuzzy";
import { dispatchDomEvent, onDomEvent } from "envim/shared/renderer/domevent";


interface Props {
  label: string | (() => React.ReactNode);
  color?: string;
  active?: boolean;
}

interface MenuProps extends Props {
  children?: React.ReactNode | ((query: string) => React.ReactNode);
  opened?: boolean;
  onClose?: () => void;
  targetStyle?: React.CSSProperties;
  trigger?: "hover" | "click-hover";
}

const openMenus = new Set<HTMLElement>();

export function menuOverlaps(bounds: DOMRectReadOnly): boolean {
  for (const menu of openMenus) {
    if (menu.matches('[role="dialog"]')) return true;
    const rect = menu.getBoundingClientRect();
    if (rect.left < bounds.right && rect.right > bounds.left &&
        rect.top < bounds.bottom && rect.bottom > bounds.top) return true;
  }
  return false;
}

export function trackMenu(element: HTMLElement | null): (() => void) | void {
  if (!element) return;
  const notify = () => dispatchDomEvent(document, appEvents.dom.menuChanged);
  const observer = new ResizeObserver(notify);

  openMenus.add(element);
  observer.observe(element);
  notify();

  return () => {
    observer.disconnect();
    openMenus.delete(element);
    notify();
  };
}

function hasContent(children: React.ReactNode): boolean {
  return React.Children.toArray(children).some(child =>
    React.isValidElement<{ children?: React.ReactNode }>(child) && child.type === React.Fragment
      ? hasContent(child.props.children)
      : true
  );
}

function useMenuHints(enabled: boolean, change: (opened: boolean) => void, openDelay: number, closeDelay: number, forceClose?: () => void) {
  const handler = React.useRef(change);
  React.useLayoutEffect(() => { handler.current = next => !next && forceClose ? forceClose() : change(next); }, [change, forceClose]);

  const pending = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => pending.current?.abort(), []);
  const hold = React.useCallback(() => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const cancel = () => controller.abort();
    const timer = window.setTimeout(cancel, openDelay);
    controller.signal.addEventListener("abort", () => window.clearTimeout(timer));
    for (const event of ["pointerdown", "click"]) {
      document.addEventListener(event, cancel, { capture: true, signal: controller.signal });
    }
  }, [openDelay]);
  const hintClose = React.useCallback(() => {
    hold();
    handler.current(false);
  }, [hold]);
  const dropdown = React.useRef<HTMLDivElement | null>(null);
  const onChange = (next: boolean) => {
    if (!next && dropdown.current?.hasAttribute("data-hint-pinned")) return;
    if (!pending.current || pending.current.signal.aborted) change(next);
  };

  const track = React.useCallback((element: HTMLDivElement) => {
    dropdown.current = element;
    const release = onDomEvent(element, navigationEvents.dom.hintDismissed, hintClose);
    const untrack = trackMenu(element);
    return () => {
      dropdown.current = null;
      release();
      untrack?.();
    };
  }, [hintClose]);
  return { onChange, hold, openDelay, closeDelay, target: { "data-hint-menu": enabled || undefined }, track };
}

const dropdownStyle: React.CSSProperties = { maxHeight: "50vh", maxWidth: "50vw", overflowY: "auto" };
const activeStyle: React.CSSProperties = { background: "var(--mantine-primary-color-light)" };

export function MenuLabelComponent({ color, active, ...props }: Omit<React.ComponentProps<"button">, "color"> & { color?: string; active?: boolean }) {
  return <UnstyledButton {...props} className="envim-menu-label" c={color} data-active={active || undefined} />;
}

export function MenuComponent({ label, color, active, children, opened: controlled, onClose, targetStyle, trigger = "hover" }: MenuProps) {
  const [opened, setOpened] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const search = React.useRef<HTMLInputElement>(null);
  const force = React.useRef(false);
  const searchable = typeof children === "function";
  const content = searchable ? children(query.trim().toLowerCase()) : children;
  const disabled = !searchable && !hasContent(content);
  const { track, target, hold, ...hover } = useMenuHints(controlled === undefined && hasContent(content), onChange, 150, 250, close);

  React.useEffect(() => {
    const dropdown = search.current?.closest("[data-menu-dropdown]");
    const first = query.trim() && [...dropdown?.querySelectorAll("[data-menu-item]:not([data-disabled])") ?? []]
      .find(item => item.closest("[data-menu-dropdown]") === dropdown);

    first && first.setAttribute("data-menu-active", "true");
  }, [query]);

  function onChange(next: boolean) {
    if (!next && !force.current && document.activeElement === search.current) return;
    if (!next && force.current) hold();
    force.current = false;
    if (controlled === undefined) setOpened(next);
    else if (!next) onClose?.();
  }

  function close() {
    force.current = true;
    onChange(false);
  }

  return (
    <Menu opened={controlled ?? opened} {...hover} disabled={disabled} trigger={controlled === undefined ? trigger : "click"} position="bottom-start" shadow="md" trapFocus={false} returnFocus={false}>
      <Menu.Target>
        <div {...target} data-disabled={disabled || undefined} style={{ display: "flex", alignItems: "center", alignSelf: "center", flexShrink: 0, ...targetStyle }}>
          {typeof label === "string"
            ? <MenuLabelComponent color={color} active={active}>{label}</MenuLabelComponent>
            : label()}
        </div>
      </Menu.Target>
      <Menu.Dropdown data-menu-dropdown data-hint-dropdown ref={track} style={dropdownStyle} onClickCapture={() => { force.current = true; setTimeout(() => force.current = false); }}>
        {searchable && <Menu.Search ref={search} size="xs" placeholder="Search" value={query} onChange={e => setQuery(e.currentTarget.value)}
          onKeyDown={e => e.key === "Escape" && close()}
          onBlur={e => (e.relatedTarget as HTMLElement | null)?.closest("[data-menu-dropdown]") || close()} />}
        {content}
      </Menu.Dropdown>
    </Menu>
  );
}

export function TreeMenuItemsComponent<T extends { name: string }>({ items, query, text, active, render }: {
  items: T[];
  query: string;
  text?: (item: T) => string;
  active?: (item: T) => boolean;
  render: (item: T, label: string) => React.ReactNode;
}) {
  if (query) {
    return <>{fuzzySearch(items, query, text).map(item => render(item, item.name))}</>;
  }

  return renderTree(items, "", active, render);
}

function renderTree<T extends { name: string }>(items: T[], prefix: string, active: ((item: T) => boolean) | undefined, render: (item: T, label: string) => React.ReactNode): React.ReactNode {
  const scoped = items.filter(item => item.name.startsWith(prefix));
  const groups = new Set(scoped.map(item => item.name.slice(prefix.length).split("/")).filter(parts => parts.length > 1).map(parts => parts[0]));

  return <>
    {[...groups].map(group => (
      <SubMenuComponent key={`${prefix}${group}`} color="cyan" label={`󰉋 ${group}`} active={scoped.some(item => item.name.startsWith(`${prefix}${group}/`) && active?.(item))}>
        {renderTree(items, `${prefix}${group}/`, active, render)}
      </SubMenuComponent>
    ))}
    {scoped.filter(item => !item.name.slice(prefix.length).includes("/")).map(item => render(item, item.name.slice(prefix.length)))}
  </>;
}

export function SubMenuComponent({ label, color, active, leftSection, children }: React.PropsWithChildren<Props & { leftSection?: React.ReactNode }>) {
  const [opened, setOpened] = React.useState(false);
  const enabled = hasContent(children);
  const { track, target, hold: _, ...hover } = useMenuHints(enabled, setOpened, 100, 200);
  return (
    <Menu.Sub opened={opened} {...hover} disabled={!enabled} floatingStrategy="fixed">
      <Menu.Sub.Target>
        <Menu.Sub.Item {...target} color={color} leftSection={leftSection} style={active ? activeStyle : undefined}>
          {typeof label === "string" ? label : label()}
        </Menu.Sub.Item>
      </Menu.Sub.Target>
      <Menu.Sub.Dropdown data-menu-dropdown data-hint-dropdown ref={track} style={dropdownStyle}>
        {children}
      </Menu.Sub.Dropdown>
    </Menu.Sub>
  );
}

type MenuItemProps = Omit<React.ComponentProps<"div">, "color"> & {
  active?: boolean;
  disabled?: boolean;
  color?: string;
  leftSection?: React.ReactNode;
  rightSection?: React.ReactNode;
  closeMenuOnClick?: boolean;
};

export function MenuItemComponent({ active, color, style, ...props }: MenuItemProps) {
  return <Menu.Item component="div" color={color} {...props} style={{ ...(active ? activeStyle : {}), ...style }} />;
}
