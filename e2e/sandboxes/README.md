# Editor sandboxes

Model-faithful stand-ins for the editors behind the sites the Vim layer is
tested against. They run the real open-source editor framework and a
representative schema; the tests assert the editor's own model, not only the
DOM.

- `prosemirror-jira.js` — ProseMirror with an ADF-like inline code mark that
  renders as `<span class="code">`, plus Jira's backtick input rule.
- `quill-slack.js` — Quill/Delta, the framework Slack historically used for
  its composer, with inline code.
- `slate-discord.jsx` — Slate, the framework Discord's composer uses, with a
  Discord-like paragraph/code schema.

## Install and build

```sh
cd e2e_tests/sandboxes
npm ci
cd ../..
yarn build:sandboxes
```

The bundles are written to `e2e_tests/sandboxes/dist/` and are gitignored.
`yarn test:e2e` runs `build:sandboxes` for you; run `npm ci` once in this
directory first.

## What the tests check

`e2e_tests/editor_sandboxes.local.test.ts` drives the real bundle through
Tridactyl's key mappings and reads `window.docJSON()` / `window.docText()`:

- ProseMirror keeps the `span.code` mark across `x`, and Jira's backtick
  input rule runs while typing through Tridactyl's insert mode.
- Quill keeps its inline-code Delta across `x`.
- Slate accepts page-first deletes (`dw` and `x`): Slate only follows native
  `beforeinput`, so `deleteRichSelection` now dispatches a synthetic
  `beforeinput` after the keydown is ignored by the page. The sandbox pins
  that path.

These sandboxes are approximations, not clones of Jira, Slack or Discord.
They model the editor framework, schema, and input behavior. Site chrome,
authentication, server state and proprietary plugins are out of scope; those
need the manual live-site checklist.
