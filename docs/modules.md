# Building and publishing a module

A module adds objects, rules, workflows, pages and reports to a workspace. Everything in it is
data: the platform checks it, installs it through the change pipeline, and the workspace can
change it afterwards. This guide goes from an empty folder to a module listed in Settings > Modules.
Modules are free for now. Design: ADR 0030; spec: `docs/specs/marketplace.md`.

Today you build modules in a checkout of this repository: the SDK (`@ew/sdk`), its test harness
(`@ew/sdk/testing`) and the `ew-module` command live here. You need Node 22+, pnpm and the local
stack (`pnpm infra:up`: Postgres, OpenFGA and file storage) for scenario tests.

## 1. Create it

```sh
pnpm new-module site-visits "Visits to customer sites"
```

You get `modules/site-visits`:

```
src/
  module.ts         manifest and the layer, in order
  shared/build.ts   builders: object, field, define, options, f (a formula)
  items/item.ts     the first object
tests/
  module.test.ts    the package installs and declares what it should
  item.test.ts      a scenario on a real database
```

The house layout: one folder per area of the business, one file per object with everything about
it (fields, flow, models, workflows, layout). Rename `items/item.ts` after your first object.
Accounting (`modules/accounting`) is the large example that follows the same layout.

Your module's key (`site-visits`) gives its namespace (`sitevisits`): every object and component
you define starts with it (`sitevisits.visit`). You change other modules only by patching them or
adding fields whose key starts with your namespace.

## 2. Describe it

In `src/module.ts`, the manifest is what Settings > Modules shows:

```ts
manifest: {
  key: 'site-visits',
  name: 'Site Visits',
  version: '0.1.0',
  tier: 'partner',                 // published modules are partner tier
  description: 'Plan and record visits to customer sites.',
  summary: 'Visits, planned and done',
  publisher: 'Acme Tools',         // your publisher's name, exactly
  categories: ['operations'],      // finance, sales, operations, people, property, industry, reporting, integrations, tools
  icon: 'calendar',
  accent: '#3f6d8c',
},
```

## 3. Add an object with its rules

`src/visits/visit.ts`, everything about a visit:

```ts
import { define, type Entry, field, NS, object, options } from '../shared/build';

export const visit: Entry[] = [
  object('visit', 'Visit', 'Visits', { titleField: 'place', layout: `layout:${NS}.visit` }),
  field('visit', 'place', 'text', 'Place', { required: true }),
  field('visit', 'hours', 'decimal', 'Hours'),
  field('visit', 'rate', 'money', 'Hourly rate'),
  field('visit', 'charge', 'money', 'Charge'),
  field('visit', 'status', 'status', 'Status', options(['planned', 'Planned', 'blue'], ['done', 'Done', 'green'])),
  // Its statuses and the moves between them.
  define(`flow:${NS}.visit`, 'flow', {
    object: `${NS}.visit`,
    field: 'status',
    name: 'Visit',
    initial: 'planned',
    states: {
      planned: { label: 'Planned', on: { finish: { target: 'done', label: 'Mark done' } } },
      done: { label: 'Done', lock: true, type: 'final' },
    },
  }),
  // A calculation, with an example the platform runs on every install.
  define(`model:${NS}.visitCharge`, 'model', {
    name: 'Visit charge',
    object: `${NS}.visit`,
    purpose: 'calculation',
    on: 'save',
    elements: [
      { id: 'hours', kind: 'input', name: 'hours', type: 'number' },
      { id: 'rate', kind: 'input', name: 'rate', type: 'money' },
      {
        id: 'charge',
        kind: 'value',
        name: 'charge',
        formula: 'IF(ISBLANK(hours) OR ISBLANK(rate), NULL, MONEY(ROUND(hours * AMOUNT(rate), 0.01, "half-up"), CURRENCY(rate)))',
      },
      {
        id: 'ex',
        kind: 'example',
        name: 'Two and a half hours at 1,000',
        asOf: '2026-12-01',
        input: { hours: '2.5', rate: { amount: '1000', currency: 'KES' } },
        expect: { charge: { amount: '2500.00', currency: 'KES' } },
      },
    ],
  }),
  // The layout of a visit's page.
  define(`layout:${NS}.visit`, 'layout', { name: 'Visit', template: 'standard', elements: [/* sections and fields */] }),
];
```

List it in `module.ts`: `layer: [...visit]`. Rules belong in models, flows and workflows, never in
code you run yourself. Logic that a formula cannot express runs as WebAssembly at an extension point
(`docs/extensions.md`).

A calculation can also add up the records that link to this one, with `aggregates`; it is worked out
again when one of those changes. List inputs in `emptyIsZero` to count an empty field, or a sum over no
records, as 0. The Builder writes the same models under New calculated field (ADR 0048), so making one
there and reading it back with `metadata.resolved` is a quick way to see the shape.

### Prices, names and dates that start filled in

```ts
field('line', 'price', 'money', 'Price', { fillFrom: 'item.price' }), // copied when left empty, then its own (ADR 0050)
field('payment', 'paidOn', 'date', 'Date', { required: true, defaultValue: 'today' }),
```

An object is named after one of its own text fields, never after a link. To name a line after its item,
give it a hidden text field with `fillFrom: 'item.name'` and make that the `titleField`.

### Things that can run out

Rooms, tents, vehicles, places in a class: the object that takes them declares its `capacity`, and the
platform refuses a save that would take more than there is at any moment, also when two people save at
once (ADR 0049).

```ts
object('night', 'Night', 'Nights', {
  capacity: {
    resource: 'room', // the link to what is taken
    quantity: 'beds', // how much; one when left out
    from: 'stay.start', // the period, here or one link away; two dates include the last day
    to: 'stay.end',
    limit: 'beds', // how much there is: a number field of the room
    while: { field: 'stay.status', in: ['booked', 'in'] }, // when it counts
    openWhile: ['in'], // still counts after the last day, until it moves on
  },
}),
```

The lines of a record show how many are free in its period, and `capacity.free` answers the same.

### Documents to print or send

A `document` component is a PDF of a record: a quote, a receipt, a delivery note (ADR 0047). It names
what is printed; the logo, business details and record number are always at the top.

```ts
define(`document:${NS}.receipt`, 'document', {
  name: 'Receipt',
  object: `${NS}.payment`,
  party: { field: 'visit.site', label: 'Received from', fields: ['phone'] }, // follows up to two links
  fields: [{ field: 'paidOn', label: 'Date' }],
  totals: [{ field: 'amount', label: 'Paid' }], // stored amounts; a document adds nothing up
  notes: [{ text: 'Thank you.' }],
}),
```

`lines` prints the records that are part of this one as a table: `{ object, via, columns }`. `stages`
offers the document only then, and `signatures` prints lines to sign on.

### Sample data for a demo

A `sample` component describes records the way someone would type them. People who manage the setup
load, reset and remove them in Settings > Sample data (ADR 0045):

```ts
define(`sample:${NS}.demo`, 'sample', {
  name: 'A week of visits',
  elements: [
    { id: 'westlands', object: `${NS}.site`, values: { name: 'Westlands (sample)', email: 'site@example.com' } },
    {
      id: 'v1',
      object: `${NS}.visit`,
      values: { site: { $ref: 'westlands' }, day: { $day: -2 }, start: { $day: -2, $time: '09:30' } },
      events: ['finish'], // status changes, in order
    },
    { id: 'v1-note', change: 'v1', values: { note: 'Gate needs a new lock' } }, // a later change
  ],
}),
```

Elements run from top to bottom and may refer only to earlier ones. Calculated fields and numbers are
filled in as always. Email addresses must be at `example.com` or another reserved domain. A file or
picture field takes a file of the module: put it in `samples/` and write `photos: { $file: 'samples/tent.jpg' }`.

## 4. Test it

Two kinds of tests, both through the real install path (never import your module's source in its
tests):

```ts
// Models and the package: fast, no database.
const ws = await createTestWorkspace({ install: ['site-visits'] });

// Scenarios: the whole platform on a real database, with people in roles.
const s = await createScenario({ install: ['site-visits'], baseCurrency: 'KES', people: { viewer: 'viewer' } });
const v = await s.create('sitevisits.visit', { place: 'Westlands', hours: '2.5', rate: { amount: '1000', currency: 'KES' } });
expect(v.values['charge']).toEqual({ amount: '2500', currency: 'KES' });
expect((await s.refusal(s.create('sitevisits.visit', { place: 'X' }, 'viewer'))).code).toBe('FORBIDDEN');
await s.transition('sitevisits.visit', v.id, 'finish');
await s.loadSample(); // the sample data of the modules, as Settings loads it
await s.close();
```

Run them: `pnpm ew-module test modules/site-visits` (or `pnpm nx test module-site-visits`).

## 5. Keys and a publishing token

You need a publisher. Publishing is by invitation for now: we make the publisher for your company
and add you to it. Then:

```sh
pnpm ew-module keygen ~/.ew-keys          # publisher.key (secret) and publisher.pub
```

In the app: your menu > Publishing > Keys and tokens. Paste `publisher.pub` (never the private
key) and make a publishing token. It is shown once; keep it as `EW_PUBLISH_TOKEN`.

## 6. Pack, sign and publish

```sh
pnpm ew-module pack modules/site-visits                       # dist/site-visits-0.1.0.ewpkg
pnpm ew-module sign modules/site-visits/dist/site-visits-0.1.0.ewpkg --key ~/.ew-keys/publisher.key
pnpm ew-module verify modules/site-visits/dist/site-visits-0.1.0.ewpkg --publisher-key ~/.ew-keys/publisher.pub
EW_PUBLISH_TOKEN=ewp_... pnpm ew-module publish modules/site-visits/dist/site-visits-0.1.0.ewpkg --registry https://api.epochweave.app
```

A package is one JSON file: your manifest, layer and any WebAssembly, with your signature beside
it. The registry refuses it, with the reasons, unless every check passes:

- your signature verifies with one of your publisher's keys, and nothing changed since you signed;
- the module validates: partner tier, no server code, components in your namespace, the manifest's
  publisher is your publisher's name;
- the key is not one of ours and not another publisher's;
- the version is new and higher than your last (versions never change once uploaded);
- it installs into an empty workspace with every check the platform runs on any change: references,
  types, and every model example;
- it publishes no events of its own yet (listening to other modules' events is fine);
- it is at most 2 MB.

The registry never runs your tests or any code of yours: run them before you publish.

## 7. Review

A passing version waits for review: a person at EpochWeave reads what it may do (the objects it
adds, what of other modules it changes, where its WebAssembly runs, what it needs and listens to)
and approves or rejects it. Publishing > Your modules shows each version's status and, when
rejected, the reason. Fix it and publish a new version.

An approved version is signed by the registry and appears in every workspace's Settings > Modules:
labelled Verified once two of our reviewers have checked who your company is, Community otherwise. If an approved version
turns out to be harmful, we can pull it: no new installs or upgrades to it, and workspaces that have
it see the reason. Nothing is removed from a workspace.

## For the operator

- `REGISTRY_SIGNING_KEY` (the operator console's API, `apps/admin-api`, only): the registry's
  private key, made with `pnpm ew-module keygen`. Keep it in your secret store; newlines may be
  written as `\n`. Approvals sign with it.
- `REGISTRY_PUBLIC_KEY` (the API and the worker): the matching public key, so they install
  marketplace modules without holding the signing key. `GET /v1/registry/key` shows it.
- Review happens in the operator console (ADR 0031): staff with the reviewer role invite publishers,
  review versions (with what changed since the last approved one), and two different reviewers
  make a publisher verified. Make the first console owner on the server with
  `pnpm nx run admin-api:create-owner --args="--email=you@company.com"`.
