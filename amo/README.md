# AMO listing assets

This directory holds the non-code material for the addons.mozilla.org listing.
It is not copied into the extension package.

| File | Use |
| --- | --- |
| `metadata.json` | `web-ext sign --amo-metadata` input for the first listed submission |
| `REVIEW_NOTES.md` | Copy/paste reviewer notes for the web UI |
| `icon-512.png` | Optional high-resolution listing icon |
| `screenshot-1.png` | Product Page screenshot: normal mode in an editor |
| `screenshot-2.png` | Product Page screenshot: the in-page search prompt |
| `SCREENSHOTS.md` | Suggested captions and the regeneration command |
| `screenshot.html` | Local page used by `tests/screenshots.cjs` |

The listing icon can also use `../extension/icons/vimceratops-128.png`; AMO
resizes the upload to 32/64/128.

Before submitting, fill in `support_email` in `metadata.json` if you want a
public support address. `support_url` already points at the GitHub issue
tracker; change it if the support venue moves. `is_experimental` is `true` for
the first release; flip it to `false` once the add-on is ready for general use.

The metadata file intentionally leaves out a privacy-policy URL: the add-on
does not collect or transmit data, so AMO does not require one. Keep the
manifest declaration `data_collection_permissions.required: ["none"]` in sync
if that ever changes.

The listing icon and screenshots are original Vimceratops assets, licensed
under Apache-2.0 like the rest of the project. The icon is also covered by
`extension/icons/LICENSE`; the AMO version license is `Apache-2.0`.
