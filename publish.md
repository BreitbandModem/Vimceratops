For signing, the key thing is: **the ID is permanent and public**. It is already chosen and in the manifest.

Current manifest at `~/git/vimceratops/extension/manifest.json`:

```json
"browser_specific_settings": {
  "gecko": {
    "id": "{12592dde-4ffd-491c-bd88-4d144050e12f}",
    "strict_min_version": "142.0",
    "data_collection_permissions": { "required": ["none"] }
  }
}
```

## Chosen ID

The permanent ID is `{12592dde-4ffd-491c-bd88-4d144050e12f}`. It is already in
`extension/manifest.json`; keep it unchanged after the first signed version.
AMO treats a changed ID as a different add-on.

## Build and sign

1. Create an API key at:
   <https://addons.mozilla.org/developers/addon/api/key/>
   You get a **JWT issuer** and **JWT secret**. The secret is shown once.

2. Build and lint:
   ```sh
   cd ~/git/vimceratops
   npm run build
   npx web-ext lint --source-dir build
   ```

3. Sign for **self-distribution** (signed XPI, not listed on AMO):
   ```sh
   npx web-ext sign \
     --source-dir build \
     --artifacts-dir web-ext-artifacts \
     --api-key "$AMO_JWT_ISSUER" \
     --api-secret "$AMO_JWT_SECRET" \
     --channel=unlisted
   ```

4. Or sign for the **public AMO listing**:
   ```sh
   npx web-ext sign \
     --source-dir build \
     --artifacts-dir web-ext-artifacts \
     --api-key "$AMO_JWT_ISSUER" \
     --api-secret "$AMO_JWT_SECRET" \
     --channel=listed
   ```
   For a listed add-on you also need AMO metadata (summary, icon, screenshots, privacy/data-collection answers) and it goes through review. Broad host permissions (`<all_urls>`) are normal for an editor extension but reviewers may ask why; answer that it must work in any editable field.

5. Install the resulting `.xpi` via `about:addons` → gear → **Install Add-on From File** (or just drag it into Firefox).

## Before the first listed submission

- Add icons to the manifest and package, e.g.:
  ```json
  "icons": {
    "48": "icon-48.png",
    "96": "icon-96.png",
    "128": "icon-128.png"
  }
  ```
- The name is decided: **Vimceratops**. The permanent ID is still open and
  must be chosen before the first signed build.
- Bump `version` for every signed release.
- Keep `data_collection_permissions: { "required": ["none"] }` unless you actually add analytics/telemetry.
- The build already includes `LICENSE` and `NOTICE.md`; keep them in the zip.
- The API secret is a credential: use environment variables or a local `.env`, never commit it.

For daily personal use, `--channel=unlisted` is the easiest path: you get a permanently installable signed XPI without an AMO listing. For public distribution, use `--channel=listed`.
