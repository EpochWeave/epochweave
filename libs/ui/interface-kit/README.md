# @ew/ui/interface-kit

What a published interface is written with (ADR 0051).

- **Owner:** platform team
- **Tags:** scope:ui, type:lib

An interface is a folder in `interfaces/` (or a developer's own repository) with:

- `src/manifest.ts`: `defineManifest({...})`, its default export. What the interface needs (each need is matched to one of the
  client's fields), the choices it offers, and what people can send from it.
- `src/main.tsx`: `runInterface(manifest, View)`. The view gets rows holding only what the manifest asked for, typed from it.
- `src/styles.css`: imports this library's `styles.css`, then its own.

`<Photo id=... />` shows a photo of a record. `addUp` and `stops` run the workspace's rules on an order.

It draws with `@ew/ui/components`. `<Part need="price">` marks where a field shows, so people can press it while matching.

It runs in a page of its own with no network, no storage and no access to the app. `send` asks the app to save a record; the server
does it, with the person's own permissions and its own reading of prices and rules.
