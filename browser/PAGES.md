# Browser releases and GitHub Pages

[Open the public editor](https://gofractally.github.io/wasm-toolchain/). The editor makes no requests to a compiler server. It loads the tools and standard libraries for the selected language from the deployment. Files attached by users stay inside the browser.

## Release storage

Publish `browser-modules.zip` and optionally `Wasm-Toolchain-offline.zip` as **release attachments**. Keep binaries, compressed packs, standalone HTML, build directories and Pages artifacts out of branches and tags. A new release can reuse the same language packs if the compiler and library pins are unchanged. Do not include application SDKs, project sources supplied by users or local credentials.

The browser ZIP contains `wasm-toolchain/browser/`, `wasm-toolchain/src/fs.mjs`, `wasm-toolchain/src/wasi.mjs` and the license. Its `browser/packs/*.bin` entries are individually gzip-compressed. The offline ZIP contains only the standalone page. A checkout contains source, build recipes, small example projects and digest inventories.

## Deployment

The [Pages workflow](../.github/workflows/browser-pages.yml) uses the editor, examples, worker, runtime and documentation from the default branch. The release supplies the eight compiler and library packs and their license archive. The **Packs** link in the editor identifies the compiler release. Editor changes can ship independently of new compiler builds.

GitHub's cross-origin redirects block direct browser reads of release attachments. During deployment, Actions downloads the newest published release containing `browser-modules.zip`. It includes release candidates and ignores drafts and native-only releases. Actions verifies the ZIP against the GitHub asset digest, compares the release inventory with the checked-out `browser/pack-index.mjs` and checks every pack's size and SHA-256. Any mismatch stops deployment. The browser also verifies the packs before decompressing them.

The asset directory includes the release ID and a hash of the editor sources. Updating the editor changes module URLs even when the packs stay the same. See [release.json](https://gofractally.github.io/wasm-toolchain/release.json) for the directory, editor digest (`uiSha256`), compiler release tag and ZIP digest (`sha256`).

On GitHub, select GitHub Actions as the Pages publishing source. Publishing a release starts a [read-only source check](../.github/workflows/browser-release.yml). A successful check starts the deployment workflow on the default branch. This keeps the Pages environment restricted to that branch. The deployment job uses Pages write access and an OIDC token. The asset preparation job has read-only repository access.

For an editor-only update, merge the source changes into the default branch and run **Publish browser compiler demo** manually on that branch. Use the same workflow after adding an asset to an existing release. Publishing a draft with all assets attached avoids a partially uploaded release.

## Local verification

Run `node tests/browser-pages.mjs` for the small offline fixtures. For a full preview, use a matching release ZIP or follow [the packaging instructions](README.md#maintainer-checks). The preview uses your working copy of the editor and checks the ZIP against its pack inventory.

```sh
node tests/browser-pages.mjs dist/browser-modules.zip
node tools/browser-pages.mjs _site dist/browser-modules.zip
```

Serve the generated directory with a static server on localhost and visit `/index.html`. The deployment script also accepts an output directory alone to stage the latest published browser bundle using authenticated GitHub CLI access.
