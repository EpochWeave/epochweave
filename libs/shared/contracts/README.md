# @ew/shared/contracts

The shape of everything that crosses a boundary, as zod schemas: set-ups, change sets, modules, connectors, interfaces.

`src/domain/metadata` has one file for each kind of thing a workspace is made of (objects, views, layouts, workflows, reports,
documents); `components.ts` joins them. Start here when you add a property to a set-up: the schema decides what can be stored, and the
Builder, the API and the AI all read it.

It is used in the browser too, so nothing here may need Node.
