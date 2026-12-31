# 0043. EpochWeave is the tool Vincent uses to deliver client systems

Date: 2026-12-26. Status: accepted.

## Context

EpochWeave was planned as a platform that businesses use to build their own system: self-serve
sign-up, an AI composer, a public marketplace, developer publishing and product modules (HRM,
POS, accounting). There are no clients yet. The first clients are Kenyan businesses with an
unusual process run on Excel, WhatsApp or paper, and they will not build their own system: they
want one built for them.

## Decision

1. **EpochWeave becomes Vincent's private delivery tool.** Vincent talks to a client, builds their
   system in a workspace, demos it with realistic data, takes a deposit, then hands over logins and
   supports it. Clients use the finished system; they do not build it.
2. **One outcome counts first:** from an empty workspace to a convincing client demo in under three days, shown on a
   phone, then handed over safely. When a choice is unclear, the option that gets a demo or a safe handover sooner wins.
3. **What a delivery needs came first:** a role for the client's people, hosting on one modest server with tested
   backups, sample data, files and photos, branded documents, calculated fields made in the Builder, screens that work on
   a phone, and one timed demo (equipment hire, as a normal module).
4. **Kept working, but not extended until a client needs it:** self-serve onboarding, publishing by outside developers,
   the connector library (a connector is finished when a paying client needs it), new accounting features, and offline
   use.
5. **Every rule in AGENTS.md still applies:** engineering, security, original-code and approval rules;
   no business concept enters the platform or engine (the equipment hire demo included). Work
   happens on branches and Vincent merges. Nothing is bought, no account is created, nothing is
   deployed to a live server and no real payment or tax service is called: the work is prepared
   and the step that is Vincent's is named. Sample data is clearly fictional.

## Consequences

- The platform's generic blocks are judged by whether they shorten the next client delivery.
- Single-tenant-per-client hosting is not assumed: workspaces keep their isolation (row-level security, OpenFGA), and
  the database logins are narrow ([0052](0052-one-owner-of-the-tables.md)).
