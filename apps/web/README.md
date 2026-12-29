# The web app

What customers use: a single-page app (Vite, React) that draws every screen from the workspace's metadata and does
everything through the platform's commands (ADR 0015). Ctrl K opens the command menu from anywhere.

Run: start the API (`pnpm nx serve api`), then `pnpm nx serve web` and open http://localhost:5173. `EW_API_URL`
points the development proxy at another API. Build: `pnpm nx build web` (to `dist/apps/web`); serve it and `/v1`
from one origin.

```
src/
  main.tsx      starts it
  app/          the frame around every page: routes, providers, the shell, banners
  features/     one folder per thing people do; its screens and its logic together
  shared/       what several features use
tests/          unit and screen tests, against a fake API
e2e/            browser journeys at phone size, against the real one
```

| Feature        | What is in it                                                         |
| -------------- | --------------------------------------------------------------------- |
| account        | signing in, invitations, your profile and its security                |
| approvals      | what waits on you, and notifications                                  |
| assistant      | the chat beside the page                                              |
| builder        | objects, fields, calculations and document layouts                    |
| connectors     | outside services: the catalog, connections, making your own           |
| interfaces     | pages drawn by published interfaces: matching, customising, the frame |
| module-catalog | modules: installing them, their settings, publishing your own         |
| records        | lists and their views, forms, the record page and editing its layout  |
| reports        | reports and dashboards, and editing them                              |
| screens        | full-window screens such as a till                                    |
| settings       | the workspace's settings                                              |
| setup          | setting a workspace up, by hand or with AI                            |
| sidebar        | the sidebar and editing it                                            |
| start          | where a workspace opens                                               |
| workflows      | workflows, their editor and their runs                                |

| Shared    | What is in it                                                |
| --------- | ------------------------------------------------------------ |
| api       | calls to the server and uploads                              |
| format    | values, dates, files and countries as people read them       |
| metadata  | the workspace's objects, fields, layouts and changes to them |
| ui        | parts the design system does not have                        |
| workspace | who you are, where you are, what you may do, edit mode       |

## Where things go

- New code goes in the feature it belongs to. It moves to `shared/` when a second feature needs it.
- Logic without React goes in the feature's `domain/`, or beside the one screen that uses it.
- A feature uses another only through its `index.ts`, and never in a circle.
- `shared/` uses no feature. Neither uses `app/`; only the router reaches into a feature, to load its pages when
  they are opened.

`tests/structure.test.ts` checks these rules.

## The top of a page

- `PageHeader`, or `TitleRow` with `PageTitle` where a page has a way back above its name (`shared/ui/page.tsx`): the
  title, and the page's actions at the end of the same line, also on a phone.
- The actions are one `ActionGroup` (`@ew/ui/components`): the main one in the workspace's colour, on a laptop what else
  is wanted often, and the rest in the menu at its end. On a phone only the main one and the menu.

## While data is on its way

A screen shows its own shape: its real names and boxes, with a placeholder where each value will be. It never says
that something is empty before it knows.

- The pieces are in `@ew/ui/components`: `Loading` around them (read out once), `TextSkeleton` for a line of text (as
  high as the text it stands for), `BoxSkeleton` for anything else, `RowsSkeleton`, `FormSkeleton`, and `loading` on
  `LedgerTable` and `OptionSelect`. A spinner is only for something the person started, on its button.
- What a workspace arranges for itself (record pages, lists, reports) is drawn from its layout:
  `features/records/record-loading.tsx`, `features/reports/blocks/block-loading.tsx`.
- Before the workspace is known, `app/page-loading.tsx` picks a shape for the address from `shared/ui/page-loading.tsx`,
  which has the arrangement most workspaces share. A new page adds its shape there.
- Before the app's own code is here, `index.html` shows the frame, with `public/ahead.js`.
