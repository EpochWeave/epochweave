# Interfaces

What people see and use, written in React and published on its own (ADR 0051), apart from modules, which hold the business side:
objects, rules, workflows and reports. The app never imports an interface. It is packed, signed, reviewed and loaded at run time,
like a connector.

```sh
pnpm ew-module interface pack interfaces/building --key .keys/publisher.key
EW_PUBLISH_TOKEN=... pnpm ew-module interface publish interfaces/building/dist/epochweave.building-1.0.0.ewui --registry https://...
```

An interface names no client, object or field. It says what it needs; each workspace matches that to its own fields.
See [the kit](../libs/ui/interface-kit/README.md).
