// Finds the credentials of an SSH connection URI: the password, and the passphrase in the `pass` parameter.
// Connection reads the same text with `URL`, so both have to agree on where they are.

const mask = "***";
const unsplit = "ssh://";
const scheme = /^ssh:/i;
const presetPattern = /^\[[^\]]*\]:/;

// URL ignores control characters and spaces around the text, and tabs and line breaks anywhere in it.
function normalize(uri: string) {
  const text = uri.replace(/[\t\n\r]/g, "").trim();
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start++;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--;
  return text.slice(start, end);
}

// The text up to the first of the characters, and from it on.
function cut(text: string, characters: RegExp): [string, string] {
  const index = text.search(characters);
  return index < 0 ? [text, ""] : [text.slice(0, index), text.slice(index)];
}

function isPassphrase(item: string) {
  return !!new URLSearchParams(`&${item}`).get("pass");
}

function hasName(item: string, name: string) {
  return new URLSearchParams(`&${item}`).has(name);
}

function parse(uri: string) {
  const text = normalize(uri);
  if (!scheme.test(text)) return;

  const start = text.startsWith("//", 4) ? 6 : 4;
  const [authority, rest] = start === 6 ? cut(text.slice(start), /[/?#]/) : ["", text.slice(start)];
  const user = authority.slice(0, Math.max(0, authority.lastIndexOf("@")));
  const host = authority.slice(user.length);
  const [name, password] = cut(user, /:/);
  const [path, search] = cut(rest, /[?#]/);
  const [query, hash] = search.startsWith("?") ? cut(search, /#/) : ["", search];
  const items = query.slice(1).split("&");
  const kept = items.filter(item => !isPassphrase(item));

  const found = password.length > 1 || kept.length < items.length;
  const build = (password: string, query: string) => text.slice(0, start) + name + password + host + path + query + hash;
  const stripped = found ? build(password.length > 1 ? "" : password, query && kept.length ? `?${kept.join("&")}` : "") : text;
  const url = URL.parse(stripped);
  // An unescaped `#`, `/` or `?` in the password ends the authority early, and the rest of the password follows it.
  // Only the path of the key may have an `@` of its own there.
  const passwordOutside = (!authority.includes("@") && rest.includes("@"))
    || [path, hash, ...kept.filter(item => !hasName(item, "key"))].some(text => text.includes("@"));
  // An unescaped `#` or `&` ends a passphrase as well, even an empty one. A connection has no use for what follows it but the key.
  const passphrase = items.findIndex(item => hasName(item, "pass"));
  const passphraseOutside = passphrase >= 0
    && (hash.length > 1 || items.slice(passphrase).some(item => item && !hasName(item, "pass") && !hasName(item, "key")));
  const left = !!url?.password || !!url?.searchParams.getAll("pass").some(Boolean);
  const broken = !url || left || passwordOutside || passphraseOutside;

  if (broken) return { stripped: unsplit, masked: unsplit + mask };
  if (!found) return;

  const hidden = items.map(item => isPassphrase(item) ? item.slice(0, item.indexOf("=") + 1) + mask : item);
  return { stripped, masked: build(password.length > 1 ? `:${mask}` : password, query && `?${hidden.join("&")}`) };
}

export function hasCredentials(uri: string) {
  return !!parse(uri);
}

/** The URI without its credentials, or `ssh://` when it is not clear where they are. */
export function stripCredentials(uri: string) {
  return parse(uri)?.stripped ?? uri;
}

export function maskCredentials(uri: string) {
  return parse(uri)?.masked ?? uri;
}

export function presetKey(type: string, path: string) {
  return `[${type}]:${path}`;
}

/** Names for the presets, in the order they are saved. Equal ones are numbered from the second. */
export function presetLabels(keys: string[]): Record<string, string> {
  const used = new Set<string>();
  return Object.fromEntries(keys.map(key => {
    const prefix = presetPattern.exec(key)?.[0] ?? "";
    return [key, uniqueName(prefix + maskCredentials(key.slice(prefix.length)), used, count => ` (${count})`)];
  }));
}

/** Adds the name to the used ones, with a number when it is taken. */
export function uniqueName(name: string, used: Set<string>, suffix: (count: number) => string) {
  let unique = name;
  for (let count = 2; used.has(unique); count++) unique = name + suffix(count);
  used.add(unique);
  return unique;
}

// Where a URI ends inside another text is unknown, as URL accepts spaces and quotes in a password.
function maskEmbedded(text: string, from: number) {
  const index = text.slice(from).search(/ssh:/i);
  if (index < 0) return text;
  const start = from + index;
  return /[@?]/.test(text.slice(start)) ? `${text.slice(0, start)}${unsplit}${mask}` : text;
}

function maskText(text: string) {
  const prefix = presetPattern.exec(text)?.[0] ?? "";
  const uri = text.slice(prefix.length);
  if (!scheme.test(normalize(uri))) return maskEmbedded(text, 0);

  const masked = maskCredentials(uri);
  // Another URI may follow the first one.
  return prefix + maskEmbedded(masked, masked.search(/ssh:/i) + 4);
}

/** Masks every text and key of the arguments shown in the debug view. */
export function maskValues(value: unknown): unknown {
  if (typeof value === "string") return maskText(value);
  if (Array.isArray(value)) return value.map(maskValues);
  if (!value || typeof value !== "object" || "toJSON" in value) return value;

  const used = new Set<string>();
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [uniqueName(maskText(key), used, count => ` (${count})`), maskValues(item)]));
}
