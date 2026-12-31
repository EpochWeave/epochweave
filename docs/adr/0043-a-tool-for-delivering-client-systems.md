# 0043. EpochWeave is the tool Vincent uses to deliver client systems

Date: 2026-12-26. Status: accepted (owner's brief, 2026-12-26: "make it ready to win and serve
the first clients").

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
2. **Phase 1 is measured by one outcome:** from an empty workspace to a convincing client demo in
   under three days, shown on a phone, then handed over safely. When a choice is unclear, the option
   that gets a demo or a safe handover sooner wins, and the smallest change on what exists is
   preferred.
3. **Phase 1 packages, in order** (one per session and per pull request):
   - WP-44: prove the delivery path, including a client role and a delivery checklist.
   - WP-45: ready to host on one modest server, with backups and a tested restore.
   - WP-46: sample data defined as data, loaded and removed through the normal write path.
   - WP-47: file and photo fields in S3-compatible storage, separated by workspace.
   - WP-48: branded PDF documents whose layouts are data.
   - WP-49: calculated fields in the Builder, through the change pipeline.
   - WP-50: the client-facing screens work on a phone.
   - WP-51: a first demo built and timed (equipment hire as a normal module, a test case only).
     After WP-51, work stops and reports to Vincent. Phase 2 (private modules, reusable blocks,
     M-Pesa matching, one messaging provider, client accounts in the console, a composer that builds
     more) starts only when he says so, normally after a client has paid a deposit, in the order he
     chooses from what clients ask for.
4. **Frozen, not deleted.** The following stays in place and working, but is not extended:
   self-serve onboarding (sign-up keeps its `signups` switch); developer publishing, public
   marketplace pages and the SDK (the module system stays as Vincent's private library); the
   connector library (a connector is finished only when a paying client needs it); HRM, POS,
   payroll and new accounting features; offline mobile, ClickHouse analytics, and architecture work
   no Phase 1 package needs.
5. **Deferred:** WP-25 (offline mobile) and WP-36 (least-privilege database logins). WP-36 stays an
   open risk on the go-live checklist so Vincent decides on it before real client data goes in.
6. **Every rule in AGENTS.md still applies:** engineering, security, original-code and approval rules;
   no business concept enters the platform or engine (the equipment hire demo included). Work
   happens on branches and Vincent merges. Nothing is bought, no account is created, nothing is
   deployed to a live server and no real payment or tax service is called: the work is prepared
   and the step that is Vincent's is named. Sample data is clearly fictional.

## Consequences

- The platform's generic blocks are judged by whether they shorten the next client delivery.
- Gaps found while building the first demo (WP-51) are ranked by the time they would save on the
  next client and feed Phase 2.
- Single-tenant-per-client hosting is not assumed: workspaces keep their isolation (RLS, OpenFGA),
  and WP-36's narrower database logins remain the next isolation step if Vincent chooses it.
