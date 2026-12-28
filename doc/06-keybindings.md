# 6 Key Bindings: Normal Mode

Envim can be driven from the keyboard alone. In normal mode, a cursor of one cell moves over the whole window: the editor, web pages, the agent panel, the tab lines and the dialogs. Otherwise the keyboard belongs to Neovim, to a web page or to an input field.

The implementation is `navigation/renderer/normalmode.tsx`, with the keys in `navigation/renderer/keymap.ts`, what they do in each pane in `navigation/renderer/panes.ts`, and the hints in `navigation/renderer/uihints.ts`.

## Keys

Cmd is treated like Ctrl, except for `Ctrl+;`. Keys with Alt and keys typed into an IME are left alone. Unmapped keys are
swallowed, except Ctrl / Cmd shortcuts, which stay with the application. Holding a key does not repeat
`Enter`, `f`, `q`, `v` `V` or `y` `Y`. Release the key before using it again.

| Keys | Action |
|---|---|
| `h` `j` `k` `l` | move the cursor by one cell |
| `b` `w` | move the cursor by 15 cells to the left / right |
| `0` `$`, `H` `M` `L` | move the cursor to the left / right edge, and to the top / middle / bottom of the application window |
| `f` | hints |
| `Enter` | real click at the cursor; in a page, the keyboard then stays in the page |
| `C-h` `C-j` `C-k` `C-l` | scroll about 100px |
| `C-u` `C-d` | scroll half of the scrolled target |
| `g` `G` | top / bottom |
| `Escape` | see below |
| `/`, `n` `N` | search, next / previous |
| `q` | close the tab under the cursor |
| `:` | Neovim command line or browser address bar |
| `-` `+` | zoom |
| `C-o` `C-i`, `C-r` | back, forward, reload |
| `v` `V` | select a rectangle or full-width range on a regular page. Use only `v` to pick an element shared with the current agent session |
| `y` | copy the selected range as an image |
| `Y` | copy the visible page as an image, while no range is selected |

## Panes

An open dialog confines actions to its contents. Otherwise the cursor determines the target.
For `q`, check tab headings first. The remaining targets are the agent panel, a browser page,
a Neovim window and the rest of the application, in that order.

| Action | Neovim | page | agent tab | agent panel | other | dialog |
|---|---|---|---|---|---|---|
| move, hints | yes | yes | yes | yes | yes | yes |
| `Enter` | click | click and stay in the page | confirm the pick | click | click | click inside the dialog |
| scroll, `g` `G` | the window | the page | - | under the cursor, else the conversation | under the cursor | inside the dialog |
| `Escape` | - | cancel the range, else send Escape to the page and stop loading or searching | cancel picking | clear search | - | close (native) |
| `/` `n` `N` | Neovim search | page search | - | conversation search | - | - |
| `q` | close tab | close tab | - | - | closable tab heading only | - |
| `:` | command line | address bar | - | - | - | - |
| zoom, back, forward, reload | - | yes | - | - | - | - |
| `v` `V` | - | select a range | `v` only, shared with this session | - | - | - |
| `y` | - | copy the range | - | - | - | - |
| `Y` | - | copy the page | copy the page | - | - | - |

A dialog also keeps `Tab` for itself.

Confirming the pick of an element opens a form, whose message goes to the agent together with the element.
The page keeps no outline of it.

`Enter` in a page that is not shared with an agent leaves the keyboard in the page, whatever it
clicked. A page load, or a click that opens a new tab, returns to normal mode.

After any other click, including a hint, the keyboard stays with a text field, a select, a frame or a
Neovim window. Anything else, including buttons and checkboxes, returns to normal mode.

## Input fields

- `Escape` in the address bar, the page search, the agent prompt and the message search returns to normal mode.
- `Enter` in the message search shows the matches and returns to normal mode.
- `C-Enter` or `Cmd-Enter` in the agent prompt sends it. In a field of several lines in a form, it presses the submit
  button.
- While slash commands are suggested in the prompt, the arrow keys select one, `Enter` takes it and `Escape` closes
  the list.

## Ctrl+;

Use `Ctrl+;` to return to Envim from a field, Neovim (including its command line), or an ordinary web page.
It closes hints and menus. In Envim normal mode it keeps you there. Within a dialog it stays in the dialog.
Regular pages now receive `Escape` and `Ctrl+[` so sites can handle those keys. Agent-owned pages retain their input restrictions.

Press Ctrl alone with the character `;` as on US and Japanese layouts. If the character is missing or
`Unidentified`, Envim accepts the physical `Semicolon` key. A different character at that position
keeps its meaning, including `Ctrl+M` on French AZERTY. Layouts that need Shift for `;` (such as German)
may have no matching shortcut. OS shortcuts may also intercept it. During IME composition, finish or
cancel the conversion, release the key and press again. Envim reserves this fixed shortcut even if
a site or a custom Neovim mapping also uses it.

## Neovim input and search

Returning to Envim normal mode also puts Neovim in Normal mode. This ends Insert, Replace or
Visual mode and cancels unfinished commands and searches. Text already entered in the buffer stays.
Select the editor again with `Enter` or a window hint. With no pending prompt, `:` or `/` in an editor window
leaves Insert mode and starts a command or search there. `n` and `N` also leave Insert mode and use
Neovim's last search direction or its reverse. Neovim keeps the keyboard even when there is no search
history or no match. Use `Ctrl+;` to return.

Moving focus from Neovim to an Envim control also ends input. Browser and agent searches
use their own fields and matches independently.

## Closing a tab

Press `q` over the page, an editor split, or any part of a tab heading with a close button.
An inactive heading targets that tab directly. A split targets its entire Neovim tab.
Tab identities survive reordering. If the target disappears, no other tab takes its place.
The last Neovim tab stays open. A group heading represents multiple tabs and agent-owned tabs are
protected, so neither has a close button. Use **Cancel** in the agent panel to interrupt a prompt.

Neovim uses `confirm tabclose`. Answer any save prompt in Neovim. After closing or cancelling,
the keyboard returns to Envim. Holding `q` cannot close the next tab.

## Hints

A hint clicks its target. Hints on Neovim windows select the window, and hints on agent messages and
their scrollable blocks only move the cursor there.

While hints are shown on a menu, `C-j` `C-k` `C-d` `C-u` scroll it and label what comes into view. `Backspace`
takes back a letter, or closes the menu when no letter was typed. `Escape` closes the hints and the menus.
