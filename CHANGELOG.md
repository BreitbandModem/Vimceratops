# Changelog

All notable changes to Vimceratops. Each section lists the complete set of
changes in that release; the AMO release notes are a shorter subset selected
from this section.

## 0.3.0

- Make the AMO release skill changelog-driven
- Add the 0.2.1 changelog and release notes
- Consolidate plans into a roadmap and move technical docs
- Rewrite the README for users and add a development guide
- Link Tridactyl and turn feature status into a table
- Show the minimum Tridactyl config and link the rc file
- Drop the README settings section and point to the options page from quick start
- Streamline and clarify the theming section
- Condense theming and move CSS examples into contrib
- Clarify the README introduction, features and status
- Fix a README wording typo
- Refine README wording and keep the commands reference link
- Add a README demo attachment
- Refresh playground demo text and height
- Let the playground textarea fill the frame
- Tighten the playground layout and leave room for the badge
- Add an architecture reference and editing surface target design
- Add the editing surface contract and its executable conformance spec
- Add the flat surface driver and re-base the read path
- Add the Ace model surface behind the resolver
- Re-cut the M3 migration into gated landings after M2
- Route all flat writes through the surface and retire the Ace policy
- Add the DOM surface driver and block-scoped contract amendment
- Implement the DOM write cascade behind apply and migrate self-contained DOM writes
- Record the split between DOM writes and visual/operator work
- Give the e2e mode wait a load-proof budget
- Migrate contract-shaped visual DOM selection transforms
- Record the native-channel boundary discovered by the migration
- Remove M3d-ii from the plan and re-scope M4 as boundary formalization
- Replace settle polling with a mutation-observed signal
- Record the as-built profile mechanism
- Add the GitHub Actions CI workflow
- Mark M4 done and note CI awaits its first run
- Document the known e2e timing flakes and isolation re-run protocol
- Wait for guest readiness and the reloaded frame in e2e
- Run the e2e matrix and worker lanes sequentially in CI
- Record the first green CI run and the readiness fixes
- Route every F8 through the guest-readiness wait in e2e
- Describe the systemic F8 readiness fix
- Harden the editing-surface seam and split platform modules
- Confine contenteditable checks to the DOM boundary
- Refactor the editing stack into editor adapters and architecture metrics
- Migrate visual, operator and find to the editor adapter
- Route search and history through the editor adapter
- Complete adapter v2 and delete the legacy editing layer
- Split the rich adapter by concern
- Split rich edits and add focused rich-module tests
- Retire the mirror adapter
- Clean up historical design docs
- Add the CodeMirror 6 adapter implementation plan
- Add the CodeMirror 6 model adapter
- Reach editor models through page objects instead of eval
- Add the CodeMirror 5 model adapter
- Expand debug logging for adapter resolution and commands
- Add the live-site matrix probe and robust Notion support
- Don't mark unsaved changes for draft site rule edits
- Add the Jira live probe and harden rich edits for async editors
- Cover Jira soft-line promotion in the live probe
- Restore Jira live sessions without reopening the editor
- Install saved cookies before Jira redirects to the identity host

## 0.2.1

- Make the badge colour pickers clickable badge chips
- Add an optional keycast overlay outside insert mode
- Release the editor when a host action opens a modal
- Keep the keycast visible after commands that enter insert mode
- Keep prompt search and motions in view in rich editors
