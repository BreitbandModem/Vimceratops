---
name: AMO Release
description: Prepare and hand off a new Vimceratops release for addons.mozilla.org (AMO) — pick the version, bump it everywhere, refresh the listing metadata and release notes, run the release gates, build the XPI and reviewer source archive, and give the exact web-ext sign command. Use when asked to prepare, package, sign, or publish a new extension version.
---

# AMO release

`publish.md` is the source of truth for signing, the permanent add-on ID and
the release checklist. `amo/README.md` explains the listing assets. Read both
before changing anything.

This skill **prepares** a release. It does not submit to AMO, push, tag or
upload anything unless the user explicitly asks in this session.

## Guardrails

- Preparation only. Do not run `web-ext sign`, `git push`, `git tag` or any
  upload unless the user explicitly requests that step now.
- Never print, echo or commit `AMO_JWT_ISSUER` / `AMO_JWT_SECRET`. Check that
  they are set, nothing more.
- Keep `browser_specific_settings.gecko.id` exactly as it is. AMO treats a
  changed ID as a different add-on.
- Keep `data_collection_permissions.required: ["none"]` unless the extension
  genuinely starts collecting or transmitting data. If that changes, update
  `amo/metadata.json`, `amo/REVIEW_NOTES.md` and the privacy statements too.
- Do not invent release notes. Derive them from the commits since the last
  release and keep them in user-facing language.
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
- The manifest version is the current release. The repo has no release tags;
  the last `chore: prepare <version> release` commit marks the previous
  release.
- Run the check script early; warnings about missing `build/` or artifacts are
  expected at this stage, version mismatches are not.

### 2. Propose the version and release notes

- Version rules: patch for fixes only, minor for new user-visible features,
  major for breaking changes or a deliberate milestone.
- Read the commits since the previous release commit (`fix:`, `feat:`,
  `docs:`, `test:`, `chore:`) and draft one paragraph of user-facing release
  notes. Mention what changed for users, not internal refactors.
- Ask the user to confirm the version and the release-notes paragraph before
  editing files.

### 3. Bump the version

```sh
node .opencode/skills/amo-release/scripts/bump-version.mjs <version>
```

The script updates `extension/manifest.json`, `package.json` and both root
version fields in `package-lock.json`. Use `--dry-run` to preview. Then inspect
the diff:

```sh
git diff -- extension/manifest.json package.json package-lock.json
```

Do not use `npm version`: it would also create a commit/tag and does not touch
the extension manifest.

### 4. Update the AMO listing

- `amo/metadata.json` — replace `version.release_notes.en-US` with this
  release's paragraph.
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

### 5. Run the release gates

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

### 6. Commit, then build the source archive

`package:source` refuses a dirty tree, so commit the release first:

```sh
git add extension/manifest.json package.json package-lock.json amo/metadata.json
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

### 7. Hand off signing / submission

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

### 8. Report

Summarize:

- old → new version and the release commit hash;
- which gates ran and passed;
- artifact paths and sizes;
- whether `amo/metadata.json` release notes and reviewer notes changed;
- the channel and the exact next command, or that the release is ready for the
  user to sign.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `package:source` says the working tree is dirty | Commit every release file first; inspect `git status --porcelain`. |
| Versions disagree | Rerun `bump-version.mjs <version>`; it normalizes all three files. |
| `web-ext lint` fails on `strict_min_version` | Read the warning; `publish.md` explains why it is `142.0`. |
| AMO rejects a duplicate version | AMO never accepts the same version twice; bump before every signed build. |
| Listed submission lacks release notes | Fill `version.release_notes` in `amo/metadata.json` before signing. |
