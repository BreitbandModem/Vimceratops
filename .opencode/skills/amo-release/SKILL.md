---
name: AMO Release
description: Prepare and hand off a new Vimceratops release for addons.mozilla.org (AMO) — pick the version, bump it everywhere, refresh the listing metadata and release notes, run the release gates, build the XPI and reviewer source archive, and give the exact web-ext sign command. Use when asked to prepare, package, sign, or publish a new extension version.
---

# AMO release

`docs/RELEASING.md` is the source of truth for signing, the permanent add-on ID
and the release checklist. `amo/README.md` explains the listing assets. Read both
before changing anything.

This skill **prepares** a release. It does not submit to AMO, push or upload
anything unless the user explicitly asks in this session. It creates the local
annotated release tag as part of the workflow below.

## Guardrails

- Preparation only. Do not run `web-ext sign`, `git push`, `git tag --delete`,
  `git tag -f` or any upload unless the user explicitly requests that step now.
  The local release tag `v<version>` is created in step 8; pushing tags still
  requires explicit confirmation.
- Never print, echo or commit `AMO_JWT_ISSUER` / `AMO_JWT_SECRET`. Check that
  they are set, nothing more.
- Keep `browser_specific_settings.gecko.id` exactly as it is. AMO treats a
  changed ID as a different add-on.
- Keep `data_collection_permissions.required: ["none"]` unless the extension
  genuinely starts collecting or transmitting data. If that changes, update
  `amo/metadata.json`, `amo/REVIEW_NOTES.md` and the privacy statements too.
- Do not invent changes. `CHANGELOG.md` records every change in a release;
  the AMO release notes are only the subset the user selects from it. Never
  paste the whole changelog into the notes or omit a change from the changelog.
- `build/`, `artifacts/` and `web-ext-artifacts/` are gitignored. Never add
  them to a commit.

## Workflow

### 1. Preflight

```sh
git status --porcelain
git log --oneline --decorate -30
git log --oneline --grep='prepare .* release'
node .opencode/skills/amo-release/scripts/check-release.mjs
```

- Start from a clean tree. If there are unrelated changes, stop and ask the
  user to commit or stash them.
- Find the previous release baseline: the newest `## <version>` heading in
  `CHANGELOG.md`, or the last `chore: prepare <version> release` commit if the
  changelog has no section yet.
- The manifest version is the current release, not the new one.
- Run the check script early; warnings about missing `build/` or artifacts are
  expected at this stage, version mismatches are not.

### 2. Choose the version

- **Always ask the user for the version.** Never infer it silently from the
  commit list.
- Version rules: patch for fixes only, minor for new user-visible features,
  major for breaking changes or a deliberate milestone.
- If the user changes their mind later, rerun the bump script with the new
  version; it refuses downgrades and duplicates.

### 3. Build the changelog

`CHANGELOG.md` is the complete record of every release. The AMO release notes
are selected from it in the next step.

- Find the previous release: the most recent `## <version>` heading in
  `CHANGELOG.md`. If the file has no heading yet, use the newest
  `chore: prepare <version> release` commit as the baseline.
- List every commit since that release, oldest first:

  ```sh
  git log --reverse --no-merges --oneline <baseline>..HEAD
  ```

  Also read the commit bodies when a subject is too terse to describe.
- Add a new section at the top of `CHANGELOG.md`, after the intro:

  ```markdown
  ## <version>

  - One bullet per change since the previous release
  - Keep every change, including docs, tests and internal fixes
  ```

- Rewrite commit subjects into short, readable change lines, but do not drop
  one. Do not edit earlier sections.
- Show the new section to the user. The selection prompt in the next step is
  the confirmation.
- Bump the version only after the section exists:

  ```sh
  node .opencode/skills/amo-release/scripts/bump-version.mjs <version>
  ```

  The script updates `extension/manifest.json`, `package.json` and both root
  version fields in `package-lock.json`. Use `--dry-run` to preview, then
  inspect the diff:

  ```sh
  git diff -- extension/manifest.json package.json package-lock.json
  ```

  Do not use `npm version`: it would also create a commit/tag and does not
  touch the extension manifest.

### 4. Select the AMO release notes

- Present the new changelog bullets as a numbered multi-select question and ask
  which changes are relevant for the AMO release notes.
- **Only the changes the user selects go into the notes.** Never include the
  rest of the changelog.
- Format the notes as Markdown bullets, one line per selected change:

  ```markdown
  - Added an optional keycast overlay outside insert mode
  - Kept prompt search matches in view in rich editors
  ```

- Keep the changelog order. Each full line must be **under 100 characters**,
  including the `- ` prefix. Shorten wording rather than wrapping.
- Do not use commit hashes, commit types or internal file names.
- Join the lines with `\n` and set them as `version.release_notes.en-US` in
  `amo/metadata.json`.

### 5. Update the AMO listing

- `amo/metadata.json` — set `version.release_notes.en-US` to the selected
  bullet list from step 4.
- `amo/metadata.json` `version.approval_notes` and `amo/REVIEW_NOTES.md` — only
  when permissions, host access, data handling, activation rules or packaging
  changed. Keep both texts in sync.
- Leave `name`, `slug`, `summary`, `categories`, `homepage`, `support_url`,
  `is_experimental`, `requires_payment` and `version.license` alone unless the
  user asked to change them.
- If the UI changed, regenerate the listing screenshots (this also rebuilds
  the release XPI):

  ```sh
  npm run amo:screenshots
  ```

  Review `amo/SCREENSHOTS.md` and commit the changed PNGs.

### 6. Run the release gates

```sh
npm run typecheck
npm test
npm run package:release
npm run lint
```

- `npm run lint` needs `build/`, so it runs after `package:release`.
- Run `npm run test:e2e` when `src/` or the manifest behaviour changed and the
  user wants the full matrix. It is slow; say that before starting it.
- Do not continue while a gate fails. Fix it first; never package a failing
  tree.

### 7. Commit, then build the source archive

`package:source` refuses a dirty tree, so commit the release first:

```sh
git add CHANGELOG.md extension/manifest.json package.json package-lock.json amo/metadata.json
# also add amo/REVIEW_NOTES.md and amo/*.png when they changed
git commit -m "chore: prepare <version> release"
npm run package:source
node .opencode/skills/amo-release/scripts/check-release.mjs --expect-artifacts
```

- If `package:source` still reports a dirty tree, a release file is missing
  from the commit. Commit it and rerun; do not use `--allow-dirty` for a real
  release.
- The check must pass with the artifacts present:
  `artifacts/vimceratops-<version>.zip` and
  `artifacts/vimceratops-<version>-source.zip`.

### 8. Tag the release commit

Create an annotated tag on the release commit, matching the manifest version:

```sh
VERSION=$(node -p "require('./extension/manifest.json').version")
git tag -a "v${VERSION}" -m "Vimceratops ${VERSION}"
git tag -n --sort=-version:refname | head
```

- The tag must point at the `chore: prepare <version> release` commit (or the
  final release commit if follow-up release fixes were committed after it).
- Never move an existing tag. If `v<version>` already exists, stop and ask.
- Do not push commits or tags unless the user explicitly asks.
- Tags may be missing from older releases; mention that in the report and
  offer to backfill them at their `chore: prepare <version> release` commits.

### 9. Hand off signing / submission

Check credentials without revealing them:

```sh
test -n "${AMO_JWT_ISSUER:-}" && test -n "${AMO_JWT_SECRET:-}" \
  || echo "AMO credentials are not set"
```

Ask which channel the user wants, then give the command but do **not** run it
until they explicitly confirm.

Self-distribution (signed XPI, not listed on AMO):

```sh
npx web-ext sign \
  --source-dir build \
  --artifacts-dir web-ext-artifacts \
  --api-key "$AMO_JWT_ISSUER" \
  --api-secret "$AMO_JWT_SECRET" \
  --channel=unlisted
```

Public AMO listing:

```sh
VERSION=$(node -p "require('./extension/manifest.json').version")
SOURCE="artifacts/vimceratops-${VERSION}-source.zip"
test -f "$SOURCE" || {
  echo "missing $SOURCE; run npm run package:source" >&2
  exit 1
}
npx web-ext sign \
  --source-dir build \
  --artifacts-dir web-ext-artifacts \
  --api-key "$AMO_JWT_ISSUER" \
  --api-secret "$AMO_JWT_SECRET" \
  --channel=listed \
  --amo-metadata amo/metadata.json \
  --upload-source-code "$SOURCE" \
  --approval-timeout=0
```

`--approval-timeout=0` stops waiting for human review; the version is still
submitted. `web-ext` 8+ creates the listing when it does not exist yet.

### 10. Report

Summarize:

- old → new version and the release commit hash;
- the release tag (`v<version>`) and which commit it points at;
- the changelog bullets added and which ones the user selected for the notes;
- which gates ran and passed;
- artifact paths and sizes;
- whether `amo/metadata.json` release notes and reviewer notes changed;
- the channel and the exact next command, or that the release is ready for the
  user to sign.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `package:source` says the working tree is dirty | Commit every release file first; inspect `git status --porcelain`. |
| `CHANGELOG.md` has no section for the version | Add `## <version>` with one bullet per commit since the previous section. |
| A release-note line is 100 characters or longer | Shorten the selected bullet; do not wrap it onto a second line. |
| The notes contain unselected changes | Rebuild the notes from the user's selection only. |
| Versions disagree | Rerun `bump-version.mjs <version>`; it normalizes all three files. |
| `web-ext lint` fails on `strict_min_version` | Read the warning; `docs/RELEASING.md` explains why it is `142.0`. |
| AMO rejects a duplicate version | AMO never accepts the same version twice; bump before every signed build. |
| Listed submission lacks release notes | Fill `version.release_notes` in `amo/metadata.json` before signing. |
