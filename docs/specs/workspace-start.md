# Workspace start: onboarding, approvals, the start page and dashboards

Owner's direction, 2026-12-25 (plan doc "Workspace start, approvals and dashboards plan"; designs in
the "Workspace start" section of the design canvas). Decisions in ADR 0036. Work package WP-38.

A new workspace opens on something useful instead of a greeting page. Approvals get one place with
a badge and notifications. Dashboards are built from the reports a workspace already has.

## 1. The sidebar a workspace starts with

When nobody has arranged the sidebar it shows, in order: first screens of modules, every object people can
open, every screen, every other report and dashboard, in a group per module when there are two or more. Three
platform pages have a place of their own: **Approvals**, **Reports** and **Workflow runs**. A saved sidebar
gains new entries at its end. The sidebar itself, its groups and editing it: [sidebar.md](sidebar.md).

- The workspace Home page (greeting and shortcuts) is removed. The `home` navigation page still
  parses, so saved sidebars keep loading; it is not drawn.
- `inbox` navigation entries draw as Approvals.

## 2. Onboarding

The first owner into a workspace is sent to `/w/<id>/setup` once. Only owners see it. Each step can
be skipped, and the workspace works without any of them.

1. **Your business:** workspace name and logo.
2. **Where you work:** country. Choosing one suggests time zone, week start and date format
   (`COUNTRY_DEFAULTS`; the browser's time zone is a second hint). Each value can be changed before
   continuing. A preview shows an invoice date and this week as they will look.
3. **Money:** base currency and other currencies. The step says the base currency locks once an
   amount has been converted into it, and whether that has happened.
4. **What you do:** the owner picks one way:
   - **Describe it to the assistant.** A full-width screen: the chat (left), the suggested setup
     (middle) and the selected part in full (right).
     - The assistant asks its questions (`composer.interview`), each with a suggested answer the
       owner can change, drafts a blueprint (`composer.draft`) and revises it on request
       (`composer.revise`). Each reply names what changed.
     - The suggested setup lists modules that fit and the records the blueprint adds, each with a
       tickbox. Modules that fit are found by comparing the blueprint's objects with the objects
       each catalog module adds (`composer.suggestModules`, no AI).
     - Selecting a record shows its fields (type, required, choices), its status flow and its rules.
     - Apply installs the ticked modules (change pipeline), then previews and applies the blueprint
       against the workspace with those modules, reusing their objects where they match. Nothing
       is added before Apply.
     - After the draft, "Add a module from the catalog" adds any catalog module to the list.
   - **Choose modules yourself.** The catalog on the left; the selected module on the right with
     the records, reports and workflows it adds (`modules.contents`) and what it needs. Add installs
     the ticked modules.

What is left shows as a **setup checklist** on the start page (section 4) until every item is done
or an owner hides it. Items and when each counts as done:

| Item                | Done when                                            |
| ------------------- | ---------------------------------------------------- |
| Name                | Always (a workspace has a name)                      |
| Logo                | A logo is saved                                      |
| Country and formats | The step was confirmed or a country is set           |
| Base currency       | The step was confirmed or an amount was converted    |
| Modules             | Any module is installed or the workspace has objects |
| Your team           | Another member or an open invitation exists          |

Commands: `setup.status`, `setup.confirm` (`place`, `money`, `work`), `setup.dismiss`,
`composer.suggestModules`, `modules.contents`. Owners only, except `modules.contents` (members).

## 3. Approvals

An approval is a workflow step that waits for a person to approve or reject. A form step waits for a
person to fill in values. Both show in **Approvals**, which replaces the Inbox.

- Sidebar entry with a badge: open approvals and forms the person can decide.
- Tabs: **Waiting on me** (approvals), **Forms**, **Asked by me** (runs the person started that wait
  on someone), **Decided** (the person's decisions and those on runs they started).
- Each row: what it is about (the record that started the run, linked), the step's title, the
  workflow, who asked (the run's person), how long it has waited, when it is due.
- A side panel decides: Approve or Reject with an optional comment, or the form's fields.
- **On the record:** a record page shows "Waiting for your approval" with the same buttons when an
  open approval on that record waits on the person, and "Waiting for approval" (who it waits on,
  who asked) to anyone else who can read the record (`workflows.tasksFor`).
- Who may decide is unchanged: the roles and people the step names, checked on the server.

### Notifications

- Stored per person (`ew.notifications`, row-level security), shown from a bell in the sidebar with
  an unread dot.
- Written when an approval or form is assigned (to the step's people and the members holding its
  roles, never agents) and when one is decided (to the person whose run asked).
- Also emailed, unless the person turned email off in their profile (`notifyByEmail`).
- Commands: `notifications.list` (with the unread count), `notifications.read` (some or all).

## 4. The start page

Opening a workspace goes to its start page.

- **Workspace setting** `start.page`: what it opens, by what it is rather than its place in the
  sidebar, so rearranging the sidebar keeps it: a metadata id (`object:…`, `view:…`, `screen:…`,
  `report:…`, shared dashboards included) or `page:approvals|reports|workflows`. Owners and
  admins choose it in Settings > Start page from the sidebar's entries. Unset: the first sidebar
  entry.
- One start page per workspace, for everyone. The profile holds only a person's own settings
  (theme, formats, notification emails); a personal start page may come later if asked for.
- If the chosen entry is gone, hidden or can't be opened, the next sidebar entry the person can open
  is used. With none: a page saying there is nothing to open yet and to ask an owner.
- The setup checklist card shows at the top of the start page for owners until setup is done.
- The account's `/` opens the last workspace used on this device, else the first.

## 5. Pinned dashboards

A dashboard is a report whose blocks were pinned from other reports.

- "Pin to dashboard" on a report block: pick a dashboard or make a new one. The block and the
  dataset it shows are copied into the dashboard with a link back (`source`).
- **Shared** dashboards are workspace reports with `kind: "dashboard"`, changed by people with
  manageViews. **Personal** dashboards belong to one person (`ew.personal_dashboards`).
- A dashboard opens like a report: one period control and comparison for every block. The links to
  each block's report show only in edit mode, where blocks move, resize and are removed.
- Dashboards appear in the sidebar (shared ones by default), on the Reports page and as start pages.
- Commands: `dashboards.list`, `dashboards.get`, `dashboards.run`, `dashboards.pin`,
  `dashboards.save`, `dashboards.remove`.
- Every block shows only what the person may read, as reports do.

## 6. Not in this work

- Notes on any record: needs a link that can point at any object; comes with that field type.
- Reminders for approvals left waiting: notifications go out on assign and decide only.
- Dashboard filters beyond period and comparison (a branch filter): reports have no report-level
  filters yet.
- Offline screens and a native app (parked); ClickHouse for reports (deferred).
