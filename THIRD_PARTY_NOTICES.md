# Third-party notices

Cadre's own notice is in NOTICE. This file lists third-party work adapted into Cadre beyond that.

## yoji

Parts of the signed-in app's shell and list layout (the window, sidebar and
inset card geometry, the view header, grouped lists with sticky group headers,
row density, and their motion timings) are adapted from yoji, licensed under
the Apache License, Version 2.0. Each adapted file says so in one comment.

Source: https://github.com/firecrawl/yoji
License: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0

The yoji NOTICE file reads:

> Copyright 2026 Firecrawl
>
> This product includes software developed at Firecrawl.

Inclusion of this notice does not mean Firecrawl endorses this product. The
yoji name, logo, blossom mark and app icons are trademarks of Firecrawl, are
not licensed under the Apache License 2.0, and are not used here.

## Smooth UI AI Orb Face

Every agent's face on web and desktop (`packages/ui-web/src/agent-orb/ai-orb-face.tsx`,
`orb.tsx` and `ai-core.tsx`) is the AI Orb Face from Smooth UI, Copyright (c)
2024 Eduardo Calvo, licensed under the MIT License. The licence header stays
in each file with a note of what was changed.

Source: https://github.com/educlopez/smoothui

## Admetos conformance kit

The test-only copy of the Admetos conformance kit
(`apps/api/src/test-support/admetos-conformance/index.js`) is built from the
Admetos repository's `platform/packages/conformance`, `contracts` and `sdk`
sources, licensed under the Apache License, Version 2.0 (the licence is beside
it). It bundles jose, Copyright (c) 2018 Filip Skokan, licensed under the MIT
License. Nothing in it ships in Cadre; only the API's tests import it.

Source: https://github.com/mosnin/Admetos and https://github.com/panva/jose
