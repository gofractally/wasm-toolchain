# Browser releases and GitHub Pages

[Open the public editor](https://gofractally.github.io/wasm-toolchain/). The editor makes no requests to a compiler server. It loads the tools and standard libraries for the selected language from the deployment. Files attached by users stay inside the browser.

## Release storage

Publish `browser-modules.zip` and optionally `Wasm-Toolchain-offline.zip` as **release attachments**. Keep binaries, compressed packs, standalone HTML, build directories and Pages artifacts out of branches and tags. A new release can reuse the same language packs if the compiler and library pins are unchanged. Do not include application SDKs, project sources supplied by users or local credentials.

The browser ZIP contains `wasm-toolchain/browser/`, `wasm-toolchain/src/fs.mjs`, `wasm-toolchain/src/wasi.mjs` and the license. Its `browser/packs/*.bin` entries are individually gzip-compressed. The offline ZIP contains only the standalone page. A checkout contains source, build recipes, small example projects and digest inventories.

## Deployment

Direct browser fetches of the release attachments are blocked by GitHub's cross-origin redirects. The [workflow](../.github/workflows/browser-pages.yml) downloads the latest published release containing `browser-modules.zip` at deployment time. It includes release candidates and ignores drafts and native-only releases. It verifies the GitHub asset digest and all eight pack hashes, then stages the static site with a release-specific asset directory. A failed download or verification stops deployment. The browser checks pack digests again before decompressing. See `release.json` on the site for the published tag and bundle digest.

On GitHub, select GitHub Actions as the Pages publishing source. Publishing a release starts a [read-only source check](../.github/workflows/browser-release.yml). A successful check starts the deployment workflow on the default branch. This keeps the Pages environment restricted to that branch. The deployment reads the release from GitHub independently of the source check. When adding an asset after publication, use the workflow's manual run. Publishing a draft with all assets attached avoids a partially uploaded release. The deployment job uses Pages write access and an OIDC token. The asset preparation job has read-only repository access.

## Local verification

See [the packaging instructions](README.md#maintainer-checks). Check the resulting ZIP and preview the Pages layout without publishing.

```sh
node tests/browser-pages.mjs dist/browser-modules.zip
node tools/browser-pages.mjs _site dist/browser-modules.zip
```

Serve the generated directory with a static server on localhost and visit `/index.html`. The deployment script also accepts an output directory alone to stage the latest published browser bundle using authenticated GitHub CLI access.
