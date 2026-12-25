# 0036. Workspace start: platform pages in the sidebar, onboarding state, approvals with notifications, dashboards as reports

Date: 2026-12-25. Status: accepted, pending human review (owner's direction 2026-12-25, "implement
this end to end"; spec: docs/specs/workspace-start.md).

## Context

A new workspace opened on a greeting page with an empty sidebar. Settings such as currency and time
zone were guessed. Workflow approvals sat in an Inbox with no notifications. Dashboards were planned
as a second reporting system fed from ClickHouse.

## Decisions

1. **The default sidebar holds platform pages, not a Base module.** Approvals, Reports and Workflow
   runs are pages of the platform, so they join the sidebar the way objects already do: at the end
   of the default or saved sidebar, movable and hidable in edit mode. A module that defined
   `navigation:workspace` would clash with every workspace that already saved its sidebar, and
   would hold no business logic. The workspace Home page is removed.
2. **Onboarding state is a small table plus the real state.** `ew.workspace_setup` keeps which steps
   an owner confirmed and whether the checklist was hidden. Whether a logo, modules or team members
   exist is read from the workspace itself, so the checklist cannot drift from it.
3. **The assistant composes modules and a blueprint.** Modules that fit are found without AI, by
   matching the blueprint's objects against the objects each catalog module adds (the composer's
   matcher). Apply installs those modules first, then previews and applies the blueprint against the
   result, reusing module objects where they match. Each step goes through the change pipeline.
4. **Approvals are workflow tasks with context.** Tasks join their run's trigger record and person,
   so the list says what each is about and who asked. A record page asks only for tasks on that
   record that wait on the viewer.
5. **Notifications are rows per person, written by the workflow engine's task hooks.** The engine
   calls `taskAssigned` and `taskDecided`. The platform writes one row per recipient (the step's
   people and the members holding its roles; agents never) and emails it unless the person turned
   email off. Email failures never fail the workflow.
6. **The start page names what it opens, once per workspace.** It is stored in workspace settings
   (`start.page`) as a metadata id or a platform page, so rearranging the sidebar keeps it. The web
   app resolves it against the sidebar the person sees, so a removed or hidden entry falls back to
   the first one. There is no personal start page: the profile is about the person, and one can be
   added later if asked for.
7. **A dashboard is a report.** A shared dashboard is a `report` component with
   `kind: "dashboard"`. A personal one is a row in `ew.personal_dashboards` holding the same props.
   Pinning copies the block and its dataset, with `source` naming the report and block it came from.
   Dashboards therefore run through the same report runner, permissions, period control and edit
   mode as reports. ClickHouse stays deferred behind the runner.

## Consequences

- A pinned block does not follow later changes to its source report's dataset; pinning it again
  replaces it. The `source` link opens the report.
- Saved sidebars that listed `home` keep loading; the entry is not drawn.
- Notes on any record, approval reminders and dashboard filters beyond the period wait for later
  work (spec section 6).
