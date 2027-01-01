# The sidebar

A sidebar that opens and folds, holds many entries and has groups the workspace arranges. It is stored as the `navigation` component
of [ADR 0018](../adr/0018-record-layouts.md).

## What people see

- **Open** (240 px, icons and names) or **folded** (64 px, icons with their names on hover). A button in the
  head, Ctrl B and the command menu switch between them. It starts open on windows of 1200 px and wider.
- **Top, always in place:** the workspace's logo and name (its start page), the workspace menu, a search field
  with the assistant beside it, and Approvals with the number waiting.
- **Middle, scrolls by itself:** "Pinned" (reports in no group), then the entries in no group, then the groups.
  A list that is the only one has no name. A group's name stays in sight while its entries scroll, and the page you
  are on is scrolled into view.
- **Bottom, always in place:** Reports, Workflows and Settings side by side in one bar, for those who may open them, then
  the person's account and notifications. Someone who sees only one of them gets a plain row. The Builder (objects,
  interfaces, version history) is a part of Settings, and Settings stays lit on an object's page and in Build with AI.
- Records, screens and reports have their icon on a tile, which fills with the accent on the page you are on. Pages
  of the platform have no tile.
- Pointing at a record shows a plus that opens a new one, for people who may make it.
- A group folds by its name and shows how many entries it holds. The page you are on stays in sight. On the
  folded sidebar a folded group is one icon that opens its entries beside it.
- On a phone the same sidebar slides in, with rows of 44 px.

## What is in it without anyone arranging it

- Every object whose records people go to by themselves, every screen, and the reports modules mark `front`.
- Not the parts of other records, such as the lines of an order: they are in the order. An object marked `listed`
  is there all the same, such as payments.
- Not reports: they are on the Reports page. **Pin to sidebar**, beside each one there and in its own
  menu, puts it first in the sidebar for everyone; **Unpin** takes it out.
- "Add" in the editor offers whatever is left out: reports, records kept inside others, saved views.

## Icons

An entry shows the icon it was given in the sidebar, else that of the object, screen or report. An object is given one
in the Builder ("Name and icon") or by Build with AI. One that has none shows what its name suggests: a truck for
"Delivery", a list for "Order line". The icon picker is searched by what things are called ("money", "vehicle").

## Whose choice is what

| Choice                                                          | Belongs to                                             |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| Groups, their names and icons, the order, links, what is hidden | the workspace (`navigation.save`, needs `manageViews`) |
| Open or folded, which groups are folded                         | the person, on that device                             |

## Groups

- Without a saved arrangement, objects stand in the group and the order they ask for (`sidebar` on the object:
  `group`, `position`). Modules set it, and Build with AI does: daily records first, groups only for more than six.
- Objects that ask for no group stand in none when there is one module. With two modules or more, each is a group.
- "Use the suggested arrangement" in the editor goes back to that, and keeps the reports, links and views people added.
- A report marked `front` is the first screen of its module and stands above its records.
- A module added to an arranged sidebar brings its own group.
- Groups are one level deep.

## Editing

"Edit sidebar" is in the workspace menu and the command menu. Each group has a "…" beside its name, shown on hover,
on keyboard focus and always on touch, with "Rename group", "Add link" (it lands in that group) and "Edit sidebar".
A right-click stays the browser's own.

The sidebar is edited by itself. Editing a layout or report leaves it alone, so each Save does what
it says; leaving that page ends the edit, asking first when something changed.

Entries and groups are dragged, or moved from their menu.

- **Made by people** (groups, links, saved views): rename, choose an icon, move, hide, remove. Removing a group
  keeps its entries.
- **Records, screens and reports:** move, group, hide and choose an icon. What was added by hand can be taken out. They
  keep the name the Builder gives them, so a thing has one name everywhere. A name given in the sidebar before this change still shows, and
  "Use its own name" takes it away.
- **Platform pages:** show or hide only.

## Workflows

One entry, "Workflows", for whoever may change them: a tab with all workflows and one with their runs. The
Builder no longer lists workflows. Everybody else sees "Workflow runs", with only their own runs and no links to
the editor.

| All workflows | Says                                                                          |
| ------------- | ----------------------------------------------------------------------------- |
| Workflow      | its name, and only when it applies: off, unpublished changes, steps to update |
| Starts        | what sets it off, schedules in words                                          |
| Last run      | how it ended and how long ago; opens that run                                 |
| Last 30 days  | how many ran and how many failed                                              |

The one that ran last comes first. Steps and the module it came from are in the editor, not in the list.

| Runs       | Says                                                   |
| ---------- | ------------------------------------------------------ |
| Workflow   | opens the run                                          |
| Ran on     | the record, linked                                     |
| Result     | how it ended, with how long it took or what went wrong |
| Started by | the person, the schedule or the outside service        |
| Started    | how long ago; the exact time on hover                  |

The runs can be narrowed to one result. People who see only their own get their latest 200, whatever others ran
(`workflows.runs`); the counts come from `workflows.activity`, for `manageMetadata` only.

Old addresses (`/runs`, `/builder`, `/builder/~/workflows`, `/builder/workflow/...`) lead to the new ones.

## The logo

`Mark` in `@ew/ui/components` draws the logo of epochweave.com for the app and the staff console, and the
browser tabs carry the same drawing. Its slate strokes follow the text colour, as on the website, so it reads
on dark. A workspace's own logo still takes its place in that workspace.

## Acceptance tests

1. Fold and open by button and Ctrl B; the choice holds after a reload. Folded links keep their names.
2. Fold a group: its entries go, the current page stays, and it holds after a reload.
3. Two modules give two groups; one gives none. A saved arrangement wins.
4. Make a group, move entries into it and save: a client sees the same groups.
5. Records and screens that are there by themselves offer no rename or removal; what was added by hand can be taken out.
6. Without `manageViews` there is no "Edit sidebar".
7. Editing a report does not open the sidebar for editing; going to another page ends the edit.
8. A group's "…" opens with its name ready to change, or adds a link that lands in it.
9. Workflows and runs share an entry; without `manageMetadata` only runs show, without editor links.
10. The workflow list shows each last run and the counts of 30 days; runs name the record and who started them.
11. All of it works by touch at 390 px, with controls of 44 px.
12. Daily records come before lists that are set up once, in the sidebar of both modules and of a design made by AI.
13. An order and its lines give one entry, for orders. Lines can be added in the editor.
14. A report is not in the sidebar until pinned, and gone again once unpinned; a report can be the start page either way.
