# 0040. Connector actions in a side panel, grouped by domain; each step keeps its connector version

Date: 2026-12-26. Status: accepted, pending human review (owner's direction 2026-12-26: connectors
"listed on the drawer like actions, triggers", "grouped by domain like
message (send, read, delete), call (initiate, end)", "if version changes can still use its old
version, the whole workflow should note which node and version"). Refines ADR 0038 and 0039.

## Context

The workflow editor added steps from a short menu, and a connector step only named a connection
and an action. ADR 0039 pinned the connector version on the connection, so updating a connection
changed every workflow that used it at once. What is needed: a searchable panel that
shows a service's triggers and its actions, grouped by what they are about ("Message", then "Send"), and steps that stay on
the version they were added with until someone moves them to a newer one.

## Decisions

1. **The panel.** Adding a step or choosing a trigger opens a side panel, not a dialog: a search
   box, built-in steps by purpose (records, people, logic and timing, AI and messages, web), and
   apps with their logos. Opening an app shows its triggers first, then its actions grouped by
   domain. Search matches apps, groups and actions ("send message" finds Team Call, Message, Send).
   Apps not connected yet are listed too; picking one of their actions adds the step and asks for
   a connection inside it.
2. **Groups in definitions.** A connector may declare `groups` (key, name, description) and each
   action or trigger may name its `group`. Ungrouped ones are listed under "Other". Importing an
   API description makes one group per tag.
3. **Steps keep their version.** A `connectorAction` step and a `connector` trigger record the
   connector key and version they were made with. Runs use that version, also after it is pulled.
   Steps without a version use the newest (older workflows), and `workflows.save` fills it in.
4. **Updating a step, not a connection.** A step on an older version shows the newer one; "Update
   this step" lists what changes (inputs and results added or removed) and keeps the values that
   still apply. The workflow list marks workflows with steps to update.
5. **Connections hold only the sign-in.** The version leaves the connection, and
   `connections.upgrade` is removed. Direct use (the assistant, Try) uses the newest version.

## Consequences

- The connector store serves any published version of a platform connector, as before; workspace
  connectors have one current definition, so their steps follow it.
- Connector trigger rows keep the version, so a poll or delivery reads the definition the
  workflow was saved with.
- A newer version that changes the sign-in still uses the same connection; when its fields
  differ, the connection's test says what is missing.
