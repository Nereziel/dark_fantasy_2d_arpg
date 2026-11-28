# Third-party licenses / Licence externích součástí

This file records known third-party software and fonts currently loaded by Aether & Ruin. Their original licenses remain in force; the project's license split **does not relicense third-party works**.

Tento soubor eviduje známé externí knihovny a fonty, které Aether & Ruin načítá. Platí pro ně jejich původní licence; rozdělení licencí projektu **nemění licenci děl třetích stran**.

## Legacy HTML reference / Původní HTML prototyp

| Component / Součást | Use / Použití | Original license / Původní licence | License and attribution / Licence a autorství |
| --- | --- | --- | --- |
| Tailwind CSS | Loaded at runtime from `https://cdn.tailwindcss.com` | MIT | [Tailwind Labs license](https://github.com/tailwindlabs/tailwindcss/blob/main/LICENSE) — Copyright © Tailwind Labs, Inc. |
| Cinzel | Loaded from Google Fonts | SIL Open Font License 1.1 | [Cinzel OFL](https://github.com/google/fonts/blob/main/ofl/cinzel/OFL.txt) — The Cinzel Project Authors |
| MedievalSharp | Loaded from Google Fonts | SIL Open Font License 1.1 | [MedievalSharp OFL](https://github.com/google/fonts/blob/main/ofl/medievalsharp/OFL.txt) — wmk69 |
| Inter | Loaded from Google Fonts | SIL Open Font License 1.1 | [Inter OFL](https://github.com/google/fonts/blob/main/ofl/inter/OFL.txt) — The Inter Project Authors |
| Fira Code | Loaded from Google Fonts | SIL Open Font License 1.1 | [Fira Code OFL](https://github.com/google/fonts/blob/main/ofl/firacode/OFL.txt) — The Fira Code Project Authors |

These resources are currently loaded from external CDNs by `dark_fantasy_2d_arpg_engine.html`; they are **not vendored into the repository**. Font families are requested through the Google Fonts stylesheet API. This section applies to the legacy HTML reference only.

Tyto součásti se nyní načítají ze vzdálených CDN v `dark_fantasy_2d_arpg_engine.html` a **nejsou součástí repozitáře**. Jde o inventář původní HTML verze.

## Rules for new dependencies and assets / Pravidla pro nové závislosti a assety

- Preserve original license, copyright, attribution, and notice requirements for every third-party component. Do not label third-party work as MIT or proprietary unless its rights holder has licensed it that way.
- Before committing third-party art, music, sounds, fonts, code, or packages, verify their licenses are compatible with the intended distribution and record their source, license, and any required notices here.
- If third-party material is copied into the repository or bundled for distribution, include the full relevant license text and notices where required. Links alone may not satisfy redistribution requirements.
- For generated releases, review both runtime dependencies and bundled assets; retain editable/source forms where required by their licenses.
- Do not add assets with unknown provenance or rights.

- U každé externí součásti zachovej původní licenci a požadované informace o autorech.
- Před přidáním cizích assetů nebo závislostí ověř kompatibilitu licence s distribucí hry a eviduj jejich původ.
- Pokud externí dílo začne být součástí repozitáře nebo výsledného balíčku, přilož celé licenční texty a upozornění, pokud to jeho licence vyžaduje.

## Modern web client / Moderní webový klient

Inventory from `web/package-lock.json` at `f6d90aaa` (includes optional and development packages; not a claim about the final bundle). Keep actual distributed license texts, notices and any applicable source obligations with release artifacts. Review the generated bundle separately before PWA/desktop/Steam distribution.

### 0BSD (1)

- `tslib@2.9.1`

### Apache-2.0 (8)

- `@playwright/test@1.56.1 (dev)`
- `aria-query@5.3.1`
- `axobject-query@4.1.0`
- `detect-libc@2.1.2 (dev)`
- `expect-type@1.4.0 (dev)`
- `playwright@1.56.1 (dev)`
- `playwright-core@1.56.1 (dev)`
- `typescript@6.0.3 (dev)`

### BSD-3-Clause (2)

- `intl-messageformat@10.7.18`
- `source-map-js@1.2.4 (dev)`

### ISC (13)

- `cli-color@2.0.4`
- `d@1.0.2`
- `es5-ext@0.10.64`
- `es6-symbol@3.1.4`
- `es6-weak-map@2.0.3`
- `esniff@2.0.1`
- `event-emitter@0.3.7`
- `ext@1.7.0`
- `memoizee@0.4.17`
- `next-tick@1.1.0`
- `picocolors@1.1.1 (dev)`
- `timers-ext@0.1.8`
- `type@2.7.3`

### MIT (143)

- `@emnapi/core@2.0.0-beta.2 (dev)`
- `@emnapi/runtime@2.0.0-beta.2 (dev)`
- `@emnapi/wasi-threads@2.2.0 (dev)`
- `@esbuild/aix-ppc64@0.28.2 (dev)`
- `@esbuild/android-arm@0.28.2 (dev)`
- `@esbuild/android-arm64@0.28.2 (dev)`
- `@esbuild/android-x64@0.28.2 (dev)`
- `@esbuild/darwin-arm64@0.28.2 (dev)`
- `@esbuild/darwin-x64@0.28.2 (dev)`
- `@esbuild/freebsd-arm64@0.28.2 (dev)`
- `@esbuild/freebsd-x64@0.28.2 (dev)`
- `@esbuild/linux-arm@0.28.2 (dev)`
- `@esbuild/linux-arm64@0.28.2 (dev)`
- `@esbuild/linux-ia32@0.28.2 (dev)`
- `@esbuild/linux-loong64@0.28.2 (dev)`
- `@esbuild/linux-mips64el@0.28.2 (dev)`
- `@esbuild/linux-ppc64@0.28.2 (dev)`
- `@esbuild/linux-riscv64@0.28.2 (dev)`
- `@esbuild/linux-s390x@0.28.2 (dev)`
- `@esbuild/linux-x64@0.28.2 (dev)`
- `@esbuild/netbsd-arm64@0.28.2 (dev)`
- `@esbuild/netbsd-x64@0.28.2 (dev)`
- `@esbuild/openbsd-arm64@0.28.2 (dev)`
- `@esbuild/openbsd-x64@0.28.2 (dev)`
- `@esbuild/openharmony-arm64@0.28.2 (dev)`
- `@esbuild/sunos-x64@0.28.2 (dev)`
- `@esbuild/win32-arm64@0.28.2 (dev)`
- `@esbuild/win32-ia32@0.28.2 (dev)`
- `@esbuild/win32-x64@0.28.2 (dev)`
- `@formatjs/ecma402-abstract@2.3.6`
- `@formatjs/fast-memoize@2.2.7`
- `@formatjs/icu-messageformat-parser@2.11.4`
- `@formatjs/icu-skeleton-parser@1.8.16`
- `@formatjs/intl-localematcher@0.6.2`
- `@jridgewell/gen-mapping@0.3.13`
- `@jridgewell/remapping@2.3.5`
- `@jridgewell/resolve-uri@3.1.3`
- `@jridgewell/sourcemap-codec@1.6.0`
- `@jridgewell/trace-mapping@0.3.31`
- `@napi-rs/wasm-runtime@1.2.6 (dev)`
- `@oxc-project/types@0.156.0 (dev)`
- `@rolldown/binding-android-arm-eabi@1.2.19 (dev)`
- `@rolldown/binding-android-arm64@1.2.19 (dev)`
- `@rolldown/binding-darwin-arm64@1.2.19 (dev)`
- `@rolldown/binding-darwin-x64@1.2.19 (dev)`
- `@rolldown/binding-freebsd-x64@1.2.19 (dev)`
- `@rolldown/binding-linux-arm-gnueabihf@1.2.19 (dev)`
- `@rolldown/binding-linux-arm64-gnu@1.2.19 (dev)`
- `@rolldown/binding-linux-arm64-musl@1.2.19 (dev)`
- `@rolldown/binding-linux-ppc64-gnu@1.2.19 (dev)`
- `@rolldown/binding-linux-s390x-gnu@1.2.19 (dev)`
- `@rolldown/binding-linux-x64-gnu@1.2.19 (dev)`
- `@rolldown/binding-linux-x64-musl@1.2.19 (dev)`
- `@rolldown/binding-openharmony-arm64@1.2.19 (dev)`
- `@rolldown/binding-wasm32-wasi@1.2.19 (dev)`
- `@rolldown/binding-win32-arm64-msvc@1.2.19 (dev)`
- `@rolldown/binding-win32-x64-msvc@1.2.19 (dev)`
- `@rolldown/pluginutils@1.1.1 (dev)`
- `@sveltejs/acorn-typescript@1.0.13`
- `@sveltejs/load-config@0.2.3 (dev)`
- `@sveltejs/vite-plugin-svelte@7.3.1 (dev)`
- `@tybys/wasm-util@0.10.5 (dev)`
- `@types/chai@5.2.3 (dev)`
- `@types/deep-eql@4.0.2 (dev)`
- `@types/estree@1.0.10`
- `@types/node@22.18.6 (dev)`
- `@vitest/mocker@5.1.1 (dev)`
- `@vitest/mocker/node_modules/estree-walker@3.0.3 (dev)`
- `@vitest/spy@5.1.1 (dev)`
- `acorn@8.19.0`
- `assertion-error@2.0.1 (dev)`
- `chai@6.3.0 (dev)`
- `chokidar@4.0.3 (dev)`
- `clsx@2.1.1`
- `decimal.js@10.6.0`
- `deepmerge@4.3.1`
- `devalue@5.9.4`
- `es-module-lexer@2.3.2 (dev)`
- `es6-iterator@2.0.3`
- `esbuild@0.28.2 (dev)`
- `esm-env@1.2.2`
- `esrap@2.4.2`
- `estree-walker@2.0.2`
- `eventemitter3@5.0.4`
- `fdir@6.5.0 (dev)`
- `fsevents@2.3.2 (dev)`
- `globalyzer@0.1.0`
- `globrex@0.1.2`
- `is-promise@2.2.2`
- `is-reference@3.0.3`
- `locate-character@3.0.0`
- `lru-queue@0.1.0`
- `magic-string@1.4.5 (dev)`
- `mri@1.2.0`
- `nanoid@3.3.20 (dev)`
- `obug@2.2.1 (dev)`
- `phaser@4.2.1`
- `picomatch@4.0.7 (dev)`
- `postcss@8.5.33 (dev)`
- `readdirp@4.1.2 (dev)`
- `rolldown@1.2.19 (dev)`
- `sade@1.8.1`
- `std-env@4.3.0 (dev)`
- `svelte@5.58.0`
- `svelte-check@4.7.8 (dev)`
- `svelte-i18n@4.0.1`
- `svelte-i18n/node_modules/@esbuild/aix-ppc64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/android-arm@0.19.12`
- `svelte-i18n/node_modules/@esbuild/android-arm64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/android-x64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/darwin-arm64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/darwin-x64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/freebsd-arm64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/freebsd-x64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-arm@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-arm64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-ia32@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-loong64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-mips64el@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-ppc64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-riscv64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-s390x@0.19.12`
- `svelte-i18n/node_modules/@esbuild/linux-x64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/netbsd-x64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/openbsd-x64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/sunos-x64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/win32-arm64@0.19.12`
- `svelte-i18n/node_modules/@esbuild/win32-ia32@0.19.12`
- `svelte-i18n/node_modules/@esbuild/win32-x64@0.19.12`
- `svelte-i18n/node_modules/esbuild@0.19.12`
- `svelte/node_modules/magic-string@0.30.21`
- `tiny-glob@0.2.9`
- `tinybench@6.2.4 (dev)`
- `tinyexec@1.3.1 (dev)`
- `tinyglobby@0.2.17 (dev)`
- `undici-types@6.21.0 (dev)`
- `vite@8.3.2 (dev)`
- `vite/node_modules/fsevents@2.3.3 (dev)`
- `vitefu@1.1.4 (dev)`
- `vitest@5.1.1 (dev)`
- `vitest/node_modules/obug@3.0.0 (dev)`
- `why-is-node-running@3.2.1 (dev)`
- `zimmerframe@1.1.5`

### MPL-2.0 (12)

- `lightningcss@1.33.0 (dev)`
- `lightningcss-android-arm64@1.33.0 (dev)`
- `lightningcss-darwin-arm64@1.33.0 (dev)`
- `lightningcss-darwin-x64@1.33.0 (dev)`
- `lightningcss-freebsd-x64@1.33.0 (dev)`
- `lightningcss-linux-arm-gnueabihf@1.33.0 (dev)`
- `lightningcss-linux-arm64-gnu@1.33.0 (dev)`
- `lightningcss-linux-arm64-musl@1.33.0 (dev)`
- `lightningcss-linux-x64-gnu@1.33.0 (dev)`
- `lightningcss-linux-x64-musl@1.33.0 (dev)`
- `lightningcss-win32-arm64-msvc@1.33.0 (dev)`
- `lightningcss-win32-x64-msvc@1.33.0 (dev)`
