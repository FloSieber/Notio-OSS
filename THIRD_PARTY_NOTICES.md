# Third-party notices and source availability

The MIT license in the repository root applies to original Notio OSS application code, documentation, and new SVG/text branding. Third-party components retain their own licenses. The owner confirmed the necessary rights to release the application under MIT. Previous proprietary image marks, screenshots, QA captures, and internal planning documents are excluded.

`docs/DEPENDENCIES.json` inventories every exact package resolution and integrity hash in the lockfile. `LICENSES/` preserves license/copyright/notice files from packages installed on the preparation platform. Run `npm run licenses` on each release platform after `npm ci`; optional native packages differ by platform. An absent optional binary must not be interpreted as a complete notice bundle for another platform.

## Obligations needing particular attention

| Component/license | Distribution requirements |
| --- | --- |
| BlockNote packages and related dependencies, MPL-2.0 | Preserve notices; make corresponding MPL-covered source and modifications available to recipients of executable/browser bundles. MPL does not automatically relicense separate original application files. |
| sharp native dependencies/libvips, LGPL-3.0-or-later and combined licenses | Preserve all native component notices and provide corresponding source/relinking rights as required for the exact distributed binary. Inspect each platform package and its bundled dependencies before a binary/container release. |
| elkjs, EPL-2.0 | Preserve notices and satisfy source-availability requirements for covered code distributed in executable form. |
| IBM Plex Sans, OFL-1.1 | Retain the font license and reserved-name conditions; the font remains under OFL. |
| caniuse-lite, CC-BY-4.0 | Retain attribution and relevant license/change notices for the dataset. |
| MIT, ISC, BSD, Apache-2.0, and other permissive packages | Retain applicable copyright, license, attribution, and NOTICE text. |

Package metadata is an inventory, not proof of copyright provenance. Where packages bundle other libraries, preserve their bundled notices too. The full license texts in `LICENSES/` and the package's own notices govern; the table is a maintenance aid.

## Obtaining corresponding source

Exact npm artifacts are identified by `resolved` URLs and integrity hashes in the inventory/lockfile. Upstream repository locations are included when installed metadata provides them. BlockNote source is available from <https://github.com/TypeCellOS/BlockNote>, elkjs from <https://github.com/kieler/elkjs>, and sharp's native dependency build/source references from <https://github.com/lovell/sharp-libvips>. For a binary release, archive the corresponding source at the exact revision/version, including local modifications and required build materials; a moving default branch is insufficient.

No prebuilt application, library package, or container image is published with this initial source preparation. Binary releases require a separate platform-specific source/notice review. The Dockerfile copies notices into the runtime image, but this alone does not complete all copyleft source obligations. See the [MPL text](https://www.mozilla.org/en-US/MPL/2.0/) and [FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/).
