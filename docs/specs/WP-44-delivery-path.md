# WP-44: prove the delivery path

Owner's brief, 2026-12-26 (ADR 0043). Vincent builds a system in a workspace, demos it, then hands
logins to the client, who uses it without building it.

## Journey walked in a browser

As Vincent: create a workspace, build a small system in the Builder, add a record, try a change in
a sandbox and promote it, invite a client by link, export the data. As the client: open the link,
join, use the system. Then again with the `signups` switch off: Vincent makes a new client
workspace and an invited client joins.

## Blockers found and what changed

1. **An invited person without an account could not join without making a workspace of their
   own**, and could not join at all with sign-up off: the invitation link led to sign-in, whose
   only way in for newcomers was "Create a workspace", refused while sign-up is off.
   - `GET /v1/auth/invitations/:token`: the workspace name and the invited address, for the page.
   - `POST /v1/auth/invitations/join` (name, password, token): a login for the invited address,
     joined with the invited role, signed in. The invitation is the permission, so it does not
     depend on the `signups` switch. A used or expired link is refused; an address that already
     has an account is told to sign in and accept.
   - The invitation page shows "Join {workspace}" with the address, or "Sign in to join".
2. **Someone in a workspace could not open another or make a new one** (only the API could). The
   workspace menu now lists the person's other workspaces and, for anyone who owns a workspace,
   **New workspace**. Making a workspace never depended on the switch.
3. **With sign-up off, sign-in still offered "Create a workspace".** `GET /v1/auth/sign-up` says
   whether sign-up is open; sign-in and sign-up then point newcomers to their invitation.

## The Client role

A starter role in new workspaces: reads, creates and updates every record and deletes its own,
with no capabilities. The web app shows setup only to people whose role changes it:

- The Builder, Build with AI and the assistant: `manageMetadata`. Opening the Builder or Build with
  AI by address explains that the page is for setting the system up.
- Settings: workspace pages and Modules need `manageMetadata`; Members and Agents need
  `manageMembers`; Roles needs `manageRoles`; Services, Connectors and AI need
  `manageConnections`. With none, Settings is left out of the menu.

The server already refuses each of these to people without the capability; this keeps the screens
free of what a client cannot use. Existing workspaces do not get the Client role automatically;
add it in Settings > Roles if needed.

## Tests

- API: with sign-up off, a new workspace, an invitation, its preview, a refused short password,
  joining (no workspace of the client's own, role `client`, no capabilities), and refusals for a
  used link and an existing account.
- Web: joining from the invitation page, a used link, sign-in and sign-up with sign-up closed, a
  client's menu and Settings without setup, the Builder by address, and the owner opening and
  making workspaces.
- Browser walk (local stack): every step of the journey above, with sign-up on and then off.
