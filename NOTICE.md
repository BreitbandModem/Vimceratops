This project contains code extracted from Tridactyl:

    https://github.com/tridactyl/tridactyl

Tridactyl is Copyright 2020 Colin Caine, Oliver Blanthorn and Koushien and
is licensed under the Apache License, Version 2.0. The full license text is
in LICENSE; this NOTICE preserves the upstream copyright and attribution
required by that license.

The Docs accessibility key recipe in `src/vim/sites.ts` and `src/vim/dom.ts`
is adapted from Vim-For-Docs:

    https://github.com/Greenstorm5417/Vim-For-Docs

Vim-For-Docs is licensed under the Apache License, Version 2.0.

The extracted engine is opt-in editor code from the `feature/vim-edit`
branch. The guest host layer (key normalisation, keymaps, router, target
resolution, overlay, manifest) is new; copyright in that layer remains with
its authors.

The end-to-end editor sandboxes under `e2e/sandboxes` are from Tridactyl's
test suite. They bundle ProseMirror, Quill, Slate and React under their own
licenses; they are test fixtures and are not part of the built extension.

The Vimceratops icon files in `extension/icons/` and the listing artwork in
`amo/` are original works by the Vimceratops authors and are licensed under
the Apache License, Version 2.0, the same as the rest of this project.
