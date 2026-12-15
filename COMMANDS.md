# Command reference

Keymap overrides in the options page use the same command strings as the
editor engine. This page lists all of them so you can build a mapping without
reading the source.

The defaults live in [`src/keymaps.ts`](src/keymaps.ts) and
[`src/vim/modes.ts`](src/vim/modes.ts); the command table is
[`src/vim/commands.ts`](src/vim/commands.ts).

## Command forms

| Form | Meaning |
| --- | --- |
| `vim.<command> [argument]` | Run an engine command. |
| `mode insert` | Enter insert mode. Also `normal`, `visual`, `visualline`, `operator`, `char`. |
| `prompt_search forward` | Open the `/` prompt; `backward` opens `?`. |
| `tridactyl.runbinding <context> <key>` | Run the optional Tridactyl binding for a guest context and key. |
| `composite a ; b` | Run several commands in sequence. |

Map strings use `gg`, `<C-u>`, `<S-Tab>`, `i"` and so on. An empty command in
a keymap override removes the mapping.

## Motions

| Command | Description |
| --- | --- |
| `vim.motion <motion>` | Move by a named motion (see below). |
| `vim.forward_char` | Move one character right (`l`). |
| `vim.backward_char` | Move one character left (`h`). |
| `vim.next_line` | Move to the next logical line (`j`). |
| `vim.previous_line` | Move to the previous logical line (`k`). |
| `vim.forward_word` | Move to the start of the next word (`w`). |
| `vim.backward_word` | Move to the start of the previous word (`b`). |

Names accepted by `vim.motion` (and by `vim.operator_apply` and
`vim.visual_motion`):

| Motion | Default key | Description |
| --- | --- | --- |
| `line_start` | `0` | Start of the line. |
| `line_first_nonblank` | `^` / `_` | First non-blank character. |
| `line_end` | `$` | End of the line. |
| `word_end` | `e` | End of the next word. |
| `big_word_end` | `E` | End of the next WORD. |
| `backward_word_end` | `ge` | End of the previous word. |
| `backward_big_word_end` | `gE` | End of the previous WORD. |
| `matching_bracket` | `%` | Matching bracket. |
| `previous_paragraph` | `{` | Previous paragraph/block. |
| `next_paragraph` | `}` | Next paragraph/block. |
| `document_start` | `gg` | Start of the document. |
| `document_end` | `G` | End of the document. |
| `half_page_up` | `<C-u>` | Half a page up. |
| `half_page_down` | `<C-d>` | Half a page down. |

## Editing

Every delete and change fills the unnamed register with the removed text,
without touching the system clipboard; `p`/`P` paste it like a yank.

| Command | Description |
| --- | --- |
| `vim.delete_under_caret` | Delete the character under the caret (`x`). |
| `vim.delete_to_line_end` | Delete to the end of the line (`D`). |
| `vim.delete_line` | Delete the current line (`dd`). |
| `vim.change_line` | Change the current line (`cc`). |
| `vim.open_below` | Open a line below and enter insert (`o`). |
| `vim.open_above` | Open a line above and enter insert (`O`). |
| `vim.put_after` | Put at the caret, or below the line for a linewise register (`p`). |
| `vim.put_before` | Put at the caret, or above the line for a linewise register (`P`). |
| `vim.yank_to_line_end` | Yank to the end of the line (`Y`). |
| `vim.undo` | Undo (`u`). |
| `vim.redo` | Redo (`<C-r>`). |

With the default soft open-line newline, an empty line opened by `o`/`O`
becomes a real paragraph or list-item boundary when you press Enter in insert
mode, instead of being left behind as a blank line.

## Search

| Command | Description |
| --- | --- |
| `vim.search <query>` | Select the next occurrence. |
| `vim.search_backward <query>` | Select the previous occurrence. |
| `vim.search_next` | Repeat the last search (`n`). |
| `vim.search_previous` | Repeat the last search backwards (`N`). |
| `vim.search_word_forward` | Search the word under the caret (`*`). |
| `vim.search_word_backward` | Search the word under the caret backwards (`#`). |
| `vim.search_match_forward` | Select the current or next match (`gn`). |
| `vim.search_match_backward` | Select the current or previous match (`gN`). |

Searches are literal and case-insensitive. In operator-pending or visual mode,
`gn`/`gN` apply to or extend the match, so `dgn`, `cgn` and `ygn` delete,
change or yank the current or next match. `cgn` is the usual way to change the
selected search result and step to the next one.

## Find and replace

| Command | Description |
| --- | --- |
| `vim.find` | Find a character forward (`f`); takes the character next. |
| `vim.till` | Move just before a character forward (`t`). |
| `vim.find_backward` | Find a character backward (`F`). |
| `vim.till_backward` | Move just after a character backward (`T`). |
| `vim.replace` | Replace one character (`r`); takes the replacement. |
| `vim.find_repeat` | Repeat the last find (`;`). |
| `vim.find_repeat_reverse` | Repeat the last find in reverse (`,`). |
| `vim.char_apply <code point>` | Internal: complete an armed character command. |
| `vim.char_cancel` | Internal: cancel an armed character command. |

## Operators

| Command | Description |
| --- | --- |
| `vim.operator_start d` | Arm the delete operator. Also `c` and `y`. |
| `vim.operator_apply <motion>` | Apply the armed operator to a motion. |
| `vim.operator_cancel` | Cancel the armed operator. |

The default operator argument map is in
[`src/vim/modes.ts`](src/vim/modes.ts) (`editorOperatorMaps`).

## Visual mode

| Command | Description |
| --- | --- |
| `vim.visual_motion <motion>` | Extend the selection by a named motion. |
| `vim.visual_forward_char` | Extend one character right. |
| `vim.visual_backward_char` | Extend one character left. |
| `vim.visual_next_line` | Extend to the next line. |
| `vim.visual_previous_line` | Extend to the previous line. |
| `vim.visual_forward_word` | Extend to the next word. |
| `vim.visual_backward_word` | Extend to the previous word. |
| `vim.visual_swap_ends` | Swap the selection ends (`o`). |
| `vim.visual_delete` | Delete the selection (`d`/`x`). |
| `vim.visual_change` | Change the selection (`c`). |
| `vim.visual_yank` | Yank the selection (`y`). |
| `vim.visual_put` | Put over the selection (`p`). |
| `vim.visual_deselect` | Leave visual mode and collapse to the caret. |

### Text objects

These extend the selection by a quoted or bracketed object. The `inside`
variants are `i…`; the `around` variants are `a…`.

| Command | Object |
| --- | --- |
| `vim.visual_inside_quotes` | Inside `"…"` (`i"`). |
| `vim.visual_around_quotes` | Around `"…"` (`a"`). |
| `vim.visual_inside_single_quotes` | Inside `'…'` (`i'`). |
| `vim.visual_around_single_quotes` | Around `'…'` (`a'`). |
| `vim.visual_inside_backticks` | Inside `` `…` `` (`` i` ``). |
| `vim.visual_around_backticks` | Around `` `…` `` (`` a` ``). |
| `vim.visual_inside_parens` | Inside `(…)` (`i(`). |
| `vim.visual_around_parens` | Around `(…)` (`a(`). |
| `vim.visual_inside_brackets` | Inside `[…]` (`i[`). |
| `vim.visual_around_brackets` | Around `[…]` (`a[`). |
| `vim.visual_inside_word` | Inside a word (`iw`). |
| `vim.visual_around_word` | Around a word (`aw`). |
| `vim.visual_inside_big_word` | Inside a WORD (`iW`). |
| `vim.visual_around_big_word` | Around a WORD (`aW`). |
| `vim.visual_inside_paragraph` | Inside a paragraph (`ip`). |
| `vim.visual_around_paragraph` | Around a paragraph (`ap`). |

## Visual-line mode

| Command | Description |
| --- | --- |
| `vim.visual_line_start` | Enter visual-line mode over the focus line, and the anchor's line too when a visual selection is active (`V`). |
| `vim.visual_line_next` | Extend one line down. |
| `vim.visual_line_previous` | Extend one line up. |
| `vim.visual_line_motion <motion>` | Extend by a named motion. |
| `vim.visual_line_swap_ends` | Swap the selection ends. |
| `vim.visual_line_to_char` | Return to characterwise visual mode (`v`). |
| `vim.visual_line_change` | Change the selected lines (`c`). |
| `vim.visual_line_delete` | Delete the selected lines (`d`/`x`). |
| `vim.visual_line_yank` | Yank the selected lines (`y`). |
| `vim.visual_line_put` | Put over the selected lines (`p`). |
| `vim.visual_line_deselect` | Leave visual-line mode. |
| `vim.visual_line_indent` | Indent the selected lines (`>`). |
| `vim.visual_line_outdent` | Outdent the selected lines (`<`). |

## Indent

| Command | Description |
| --- | --- |
| `vim.indent` | Indent the current line (`>>`). |
| `vim.outdent` | Outdent the current line (`<<`). |
| `vim.visual_indent` | Indent the visual selection. |
| `vim.visual_outdent` | Outdent the visual selection. |
| `vim.visual_line_indent` | Indent the selected lines. |
| `vim.visual_line_outdent` | Outdent the selected lines. |

## Tridactyl host

These commands run bindings the user configured in Tridactyl's per-client
`external*` maps. The guest normally adds them automatically from `bindings`
discovery; they are listed here for manual keymap overrides.

| Command | Description |
| --- | --- |
| `tridactyl.runbinding <context> <key>` | Run the Tridactyl binding for a guest context (`normal`, `visual`, `visualline`) and canonical key. |
| `tridactyl.runbinding host release` | The suggested release binding, typically `composite unfocus \| mode normal`, configured in the reserved `externalhost@<client-id>maps` namespace. |

`host` is a reserved protocol context: the guest calls it directly and never
requests it during discovery, so its keys are not merged into guest keymaps.
Tridactyl resolves it in `externalhost@<client-id>maps`, where the client ID is
Vimceratops's extension ID.

## See also

- [README](README.md) — installation, coexistence and the theme hook.
- [`src/keymaps.ts`](src/keymaps.ts) — the default normal-mode map.
- [`src/vim/modes.ts`](src/vim/modes.ts) — visual, visual-line and operator maps.
- [`src/vim/commands.ts`](src/vim/commands.ts) — the authoritative command table.
