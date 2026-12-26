# 6 Key Bindings: Normal Mode

Envim can be driven from the keyboard alone. In normal mode, a cursor of one cell moves over the whole window: the editor, web pages, the agent panel, the tab lines and the dialogs. Otherwise the keyboard belongs to Neovim, to a web page or to an input field.

The implementation is `navigation/renderer/normalmode.tsx`, with the keys in `navigation/renderer/keymap.ts`, what they do in each pane in `navigation/renderer/panes.ts`, and the hints in `navigation/renderer/uihints.ts`.

## Keys

Cmd is treated like Ctrl, except for `Ctrl+;`. Keys with Alt and keys typed into an IME are left alone. Unmapped keys are
swallowed, except Ctrl / Cmd shortcuts, which stay with the application. Holding a key does not repeat
`Enter`, `f`, `v` `V` and `y` `Y`.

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
| `q` | close the tab, or cancel the agent prompt |
| `:` | address bar |
| `-` `+` | zoom |
| `C-o` `C-i`, `C-r` | back, forward, reload |
| `v` `V` | select a range of the page, `V` over its full width; on a tab shared with the current agent session, pick an element |
| `y` | copy the selected range as an image |
| `Y` | copy the visible page as an image, while no range is selected |

## Panes

The pane is the one under the cursor: an open dialog first, then the agent panel, the browser page,
a Neovim window, and the rest of the application.

| Action | Neovim | page | agent tab | agent panel | other | dialog |
|---|---|---|---|---|---|---|
| move, hints | yes | yes | yes | yes | yes | yes |
| `Enter` | click | click and stay in the page | confirm the pick | click | click | click inside the dialog |
| scroll, `g` `G` | the window | the page | - | under the cursor, else the conversation | under the cursor | inside the dialog |
| `Escape` | - | cancel the range, else send Escape to the page and stop loading or searching | cancel picking | clear search | - | close (native) |
| search, `q` | - | yes | - | yes | - | - |
| address, zoom, back, forward, reload | - | yes | - | - | - | - |
| `v` `V` | - | select a range | shared with this session | - | - | - |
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

It returns to normal mode from everywhere: from a field, from Neovim and from a page. Hints and menus that are open
are closed. While Neovim's command line is open, the key goes to Neovim; otherwise Neovim cannot use it.

In a page that is not shared with an agent, `Escape` and `C-[` also return to normal mode.

## Hints

A hint clicks its target. Hints on Neovim windows select the window, and hints on agent messages and
their scrollable blocks only move the cursor there.

While hints are shown on a menu, `C-j` `C-k` `C-d` `C-u` scroll it and label what comes into view. `Backspace`
takes back a letter, or closes the menu when no letter was typed. `Escape` closes the hints and the menus.
