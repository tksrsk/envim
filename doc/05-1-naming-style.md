# 5.1 Naming Conventions & Coding Style

- **General Principle**
  - Enforce consistent naming conventions and code style project-wide to ensure readability, maintainability, and extensibility.
- **Shared Component Usage Policy**
  - Always leverage existing common components (e.g., `MenuComponent`, `DialogComponent`, `CollapseComponent` in `shared/renderer/`) and those of Mantine when implementing UI features.
  - When building new UI parts, design types and Props to maximize reusability and clear responsibility separation.
  - If similar functionality exists as a component, prioritize extending or fixing the existing one instead of duplication.
- **Type/Interface Naming**
  - UpperCamelCase (PascalCase), e.g., ISetting, PageActions.
  - Types that `shared/` exports start with `I`; types inside a feature, and private types, do not.
  - Shared data types are in `shared/common/types/`.
- **Component Naming**
  - Every React component ends with `Component`, e.g., AcpComponent. Context providers (`AppProvider`) and hooks (`useApp`) do not.
- **Variable and Function Names**
  - Use lowerCamelCase with clear, descriptive English words. Avoid abbreviations or made-up terms whenever possible. (If unavoidable, add a comment explaining the meaning.)
  - Do not give the same name to things with different roles.
- **Event Handler Naming**
  - Always use the form `on<Object><Action>`, e.g., onTextChange, onClickSave.
  - The handler of an event is named after it, `on<Scope><Domain><Action>`: `acp:session:updated` is handled by onAcpSessionUpdated.
  - An anonymous function that only delegates in one line needs no name.
- **IPC Event Naming**
  - Use `scope:domain:action`, all lowercase, words joined by hyphens, e.g., `app:theme:changed`, `acp:prompt-context:changed`.
  - The scope is the name of the feature. The domain is singular, except `status`, `focus` and `bounds`, which have no other form.
  - Requests use a verb, notices a past participle, and the answer of a form is `reply`. See `doc/03-architecture-3-ipc.md`.
- **CSS Classes**
  - Lowercase with hyphens. The classes of a component start with `envim-`, `acp-`, `browser-` or `workspace-`.
  - Generic classes without a prefix: animate, fade-in, hover, space, contents, selectable, divider, draggable, inline-block, slide-right, markdown, theme-dark, theme-light.
- **File and Directory Names**
  - Use only lowercase, no word separators (e.g., `shared/renderer/appcontext.tsx`). React component files are named `<name>.tsx`.
- **Type & Import Rules**
  - All types must be explicit; `any` is prohibited, except where libraries or the event types need it.
  - Import order: external > internal. Internal imports are written as `envim/<feature>/<process>/...`.
- **Dead Code & Unused Variables**
  - Remove promptly.
- **Code Formatting**
  - Enforce via eslint (`eslint.config.mjs`). There is no formatter; follow the surrounding code.

## Exceptions

| Names | Reason |
|---|---|
| Module constants in UPPER_SNAKE_CASE | They mark fixed values |
| Handlers of the agent protocol, e.g., onReadTextFile, onRequestPermission | They are named after the method of the protocol, not after an event of Envim |
| Hyphens in the names of tests and configuration files | The test runner and the tools expect or show them so |
| Classes that start with `mantine-` or `hljs`, and `class_` | They belong to libraries |
| Lua names `envim_*` | They are global in Neovim, where the prefix keeps them apart. User configurations may rely on them |
