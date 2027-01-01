# 0068. A sidebar of what people go to, and icons that say what a thing is

Date: 2026-12-31. Status: accepted. Replaces points of ADR 0022, ADR 0036 and ADR 0018 about what the sidebar holds without being arranged.

## Context

The default sidebar held every object, every report and every shared dashboard. Dashboards were a second thing beside reports, made by pinning
single blocks, with their own page, their own list and a table for personal ones. In a system built with Build with AI that gave a long list in
which "Hire lines" stood beside "Hires", reports had a sentence for a name, and every record had the same table icon, because no part of a design
said anything about icons.

## Decision

**The sidebar holds what people go to by itself.** An object whose records are part of another object's (a `parent` link) is found in that record
and is left out. `listed` on the object says otherwise, for parts that people also go through by themselves, such as payments. Anyone who
arranges the sidebar can still add such an object by hand.

**There are only reports.** Dashboards, shared and personal, are gone, with the pin on a block (decision 7 of ADR 0036). A report already holds
several figures, charts and lists from any records, arranged and kept to roles, so a pinned report is the dashboard.

**Reports are on the Reports page until someone pins them.** Pinning is an entry in the workspace's `navigation`, so it is
for everyone, needs `manageViews`, and has the history and rollback of any other change. There is no second place that says what is pinned. A
module's `front` report stays in the sidebar from the start.

**Icons come from one list** in `@ew/shared/contracts`, which the Builder, the sidebar, Build with AI and AI apps all choose from. An object
without an icon gets one from the last known word of its name ("Hire line" is a line), then from its fields. That is worked out when it is
drawn and never stored, so a better guess later reaches every object nobody chose an icon for.

**Objects say where they stand until somebody arranges the sidebar:** `sidebar` with a group and a position. The suggested
arrangement is worked out from them, never stored, so an object added later lands in its group and "Use the suggested arrangement" always works.

**The platform's pages take little room.** Search and approvals are at the top; Reports, Workflows and Settings are one bar at the foot, which
leaves the height to the records. The Builder is a part of Settings: both change how the workspace is set up.

**A design says how a system looks to use.** The model gives each object an icon, says which parts are `listed`, orders them and groups them when there are many, and names reports in one to three
words. The review remarks on a longer name.

## Consequences

- A shared dashboard made before is a report like any other. Personal ones are no longer reachable; their table is kept, so nothing is deleted.
- A report that the workspace made can be deleted (`reports.remove`), which only dashboards could be.
- A sidebar arranged before this keeps the lines and reports it was saved with. Each can be taken out.
- A start page may be a report that is not in the sidebar.
- The words that suggest an icon are English. Names in other languages get a plain icon until someone chooses one.
