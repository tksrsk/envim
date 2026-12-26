import { ipcRenderer } from "electron";

import { browserEvents, pageMessage } from "envim/shared/common/events";
import { hideMark, showMark } from "envim/browser/preload/keymark";

interface Account {
  user: string;
  password: string;
}

const userName = /user|mail|login|account|signin|^id$|[_-]id$/i;
const userTypes = ["text", "email", "tel", "hidden"];
let stopFill: (() => void) | undefined;
let stopFields: (() => void) | undefined;
let count = 0;

function visible(input: HTMLInputElement) {
  return input.type !== "hidden" && input.getClientRects().length > 0;
}

function fields(root: ParentNode, fill = false) {
  const inputs = [...root.querySelectorAll("input")];
  const passwords = inputs.filter(input => input.type === "password" && visible(input));
  const password = passwords.find(input => input.getAttribute("autocomplete")?.includes("current-password")) ?? passwords[0];
  const users = inputs.filter(input => userTypes.includes(input.type) && (!fill || visible(input)));
  const user = users.find(input => input.getAttribute("autocomplete")?.includes("username"))
    ?? users.find(input => visible(input) && input.type === "email")
    ?? users.find(input => visible(input) && userName.test(`${input.name} ${input.id}`))
    ?? (password ? users.filter(visible).findLast(input => inputs.indexOf(input) < inputs.indexOf(password)) : undefined);

  return { user, password };
}

function isLoginField(input: Element | null): input is HTMLInputElement {
  return input instanceof HTMLInputElement && !input.readOnly && !input.disabled &&
    (input.type === "password" || fields(input.form ?? document, true).user === input);
}

function updateMark(input: Element | null) {
  if (count > 0 && isLoginField(input)) showMark(input, openMenu);
  else hideMark();
}

function openMenu(input: HTMLInputElement) {
  const { x, y, width, height } = input.getBoundingClientRect();
  ipcRenderer.send(...pageMessage(browserEvents.page.passwordMarkClicked, { x, y, width, height }));
}

function report(target: EventTarget | null) {
  const root = target instanceof Element ? target.closest("form") ?? document : document;
  const { user, password } = fields(root);
  const account = { user: user?.value.trim() ?? "", password: password?.value ?? "" };

  if (!(password ? account.password : account.user)) return;
  ipcRenderer.send(...pageMessage(browserEvents.page.passwordSubmitted, account));
  if (account.password) watchPasswordFields();
}

function setValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function fill(account: Account, force: boolean) {
  const { user, password } = fields(document, true);

  if (user && !user.readOnly && (force || !user.value)) setValue(user, account.user);
  if (password && (force || !password.value)) setValue(password, account.password);
  return { user, password };
}

function hasPassword() {
  return [...document.querySelectorAll("input[type=password]")].some(input => input.getClientRects().length > 0);
}

function watch(onChange: () => boolean | void, ms: number) {
  const observer = new MutationObserver(() => onChange() && stop());
  const timer = window.setTimeout(stop, ms);
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
  }

  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden", "type"] });
  return stop;
}

export function setPasswordCount(next: number) {
  count = next;
  updateMark(document.activeElement);
}

export function fillPassword(account: Account, force: boolean, submit: boolean) {
  const filled = ({ user, password }: ReturnType<typeof fill>) => {
    const input = password ?? user;
    if (!submit || !input) return;

    input.focus();
    hideMark();
    ipcRenderer.send(...pageMessage(browserEvents.page.passwordFilled, input === password ? "password" : "user"));
  };
  const first = fill(account, force);

  hideMark();
  stopFill?.();
  filled(first);
  stopFill = first.password ? undefined : watch(() => {
    const next = fill(account, false);
    if (next.password) filled(next);
    return !!next.password;
  }, 30000);
}

export function watchPasswordFields() {
  const send = () => ipcRenderer.send(...pageMessage(browserEvents.page.passwordFieldChanged, hasPassword()));
  let timer = 0;

  stopFields?.();
  send();
  stopFields = watch(() => {
    clearTimeout(timer);
    timer = window.setTimeout(send, 300);
  }, 10000);
}

window.addEventListener("click", event => {
  if (event.isTrusted && event.target instanceof Element && event.target.closest("button, input[type=submit], input[type=button], input[type=image], [role=button]")) report(event.target);
}, true);

window.addEventListener("keydown", event => {
  if (event.isTrusted && event.key === "Enter" && event.target instanceof HTMLInputElement) report(event.target);
}, true);

document.addEventListener("focusin", event => updateMark(event.target as Element | null), true);

document.addEventListener("focusout", () => setTimeout(() => updateMark(document.activeElement)), true);
