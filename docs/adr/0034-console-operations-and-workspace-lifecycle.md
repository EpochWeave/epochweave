# 0034. Console part B: customer accounts, switches, notices, health, and a workspace's end of life

Date: 2026-12-25. Status: accepted (owner's direction 2026-12-25, "proceed" with WP-35 part B).
Security: needs human review before merge.

## Decision

- **Customer accounts.** Staff can find an account by email, name or id. They see how it is
  secured (password set, two-factor, sign-on providers, open sessions, last seen, a sign-in pause)
  and which workspaces it belongs to. They never see secrets.
  - Support and owners can sign a person out everywhere and email them a reset link. Staff never
    see the link.
  - They can reset two-factor after confirming who the person is; this needs a fresh code.
  - Operations and owners can lock and unlock an account; locking needs a fresh code.
  - Every action is logged with its reason, in the same transaction.
- **Ownership changes.** When no owner can act (for example, the only owner left the business), a
  staff owner can make a member the owner and optionally make the current owners admins.
  - This needs a fresh code, and only after the business confirms in writing.
  - Every owner, old and new, is emailed.
  - Permission tuples follow in the same transaction.
- **Platform switches.** A fixed catalogue, all on by default:
  - sign-up (password and first-time single sign-on);
  - the AI composer, which can also be turned off for one workspace;
  - module publishing.
    Turning a switch off for everyone needs a fresh code. Refused actions answer `FEATURE_OFF`
    (403). Each process re-reads switches every ten seconds. The command bus gets a gate that checks
    a command's switch (matched by name prefix) before it runs.
- **Notices.** Staff publish short notices (news, or needs attention) with a start and an optional
  end. Every signed-in customer sees them at the top of the app, and each person can close one in
  their browser.
- **Health.** A console page counts what needs attention:
  - events waiting and the oldest one's age, deliveries retrying and dead;
  - failed runs;
  - queued permission changes;
  - workspaces suspended, being deleted and deleted;
  - database answer time and size, migrations applied, and the newest exchange rates.
    It shows counts only, no customer data.
- **Deleting a workspace.** Only a person who owns the workspace can ask, never an agent, and they
  must type its exact name.
  - Every owner is emailed. The workspace keeps working, with a banner for everyone.
  - Any owner can cancel within 30 days.
  - After that the worker deletes it with its sandboxes: every row, its schema, its record history.
  - The staff log records the deletion first and keeps its entries. The workspace's row stays as
    a tombstone holding only its name and `purged_at`, so the log can still name it.
  - Staff cannot delete or cancel; they only see the date.
- **Exporting a workspace.** Owners signed in as themselves (not agents) download everything as one
  JSON document: settings, members, the workspace's own metadata and installed modules, and every
  record they can read. It is streamed page by page and rate-limited per person.
- **Mail from the console API.** It now needs a mail server in production (`SMTP_URL`), and it needs
  the customer app's address (`CUSTOMER_WEB_URL`) for reset links.

## Consequences

- `dropTenant` treats tables that refuse deletes as evidence: their rows stay, and the tenant row
  becomes a tombstone. The staff log's trigger now raises `insufficient_privilege`, like the
  record history's.
- OpenFGA tuples of a deleted workspace are not removed. They hold only ids, and nothing can reach
  them because the memberships are gone. Cleaning them up is a later operations task.
- An export of a very large workspace runs as long as reading every record takes. It is one
  request, so a proxy timeout can cut it. Exports to object storage can come with WP-28's
  background jobs.
- The console still uses the owner database login. Least-privilege logins (a small DDL service,
  so the worker and console can drop the owner login) move to a package of their own, WP-36.
