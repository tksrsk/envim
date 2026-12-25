# Normal mode keys

Cmd is treated like Ctrl. Keys with Alt and keys typed into an IME are left alone. Unmapped keys are
swallowed, except Ctrl / Cmd shortcuts, which stay with the application.

| Keys | Action |
|---|---|
| `h` `j` `k` `l`, `b` `w`, `0` `$`, `H` `M` `L` | move the cursor (`0 $ H M L` relative to the window) |
| `f` | hints |
| `Enter` | real click at the cursor |
| `C-h` `C-j` `C-k` `C-l` | scroll about 100px |
| `C-u` `C-d` | scroll half of the scrolled target |
| `g` `G` | top / bottom |
| `Escape` | see below |
| `/`, `n` `N` | search, next / previous |
| `q` | close the tab, or cancel the agent prompt |
| `C-Enter` | send the agent prompt |
| `:` | address bar |
| `-` `+` | zoom |
| `C-o` `C-i`, `C-r` | back, forward, reload |
| `v` | pick an element of a tab shared with the current agent session |

## Panes

The pane is the one under the cursor: an open dialog first, then the agent panel, the browser page,
a Neovim window, and the rest of the application.

| Action | Neovim | page | agent tab | agent panel | other | dialog |
|---|---|---|---|---|---|---|
| move, hints | yes | yes | yes | yes | yes | yes |
| `Enter` | click | click the page | confirm the pick | click | click | click inside the dialog |
| scroll, `g` `G` | the window | the page | - | under the cursor, else the conversation | under the cursor | inside the dialog |
| `C-;` | Neovim | page (address bar on a blank page) | - | prompt | Neovim or page | field under the cursor, else the first |
| `Escape` | - | send Escape to the page and stop loading or searching | cancel picking | clear search | - | close (native) |
| search, `q` | - | yes | - | yes | - | - |
| address, zoom, back, forward, reload | - | yes | - | - | - | - |
| `v` | - | - | shared with this session | - | - | - |
| `C-Enter` | - | - | - | yes | - | - |

A dialog also keeps `Tab` for itself.

After a click the keyboard stays with a text field, a select, a frame or a Neovim window. Anything else,
including buttons and checkboxes, returns to normal mode.

## Ctrl+;

1. With hints or a menu open, it closes them.
2. In a field, in Neovim or in the page, it returns to normal mode. While Neovim's command line is open
   the key goes to Neovim.
3. In normal mode, it moves the keyboard to the pane under the cursor (the `C-;` row above). It does
   not switch the Neovim window.

In a page that is not shared with an agent, `Escape` and `C-[` also return to normal mode.

## Hints

A hint clicks its target. Hints on Neovim windows select the window, and hints on agent messages and
their scrollable blocks only move the cursor there.

While hints are shown on a menu, `C-j` `C-k` `C-d` `C-u` scroll it and label what comes into view.
