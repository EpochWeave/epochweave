# 0014. Connections: protocols in the platform, providers in modules, one guarded way out

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-23. Touches secrets and outbound network
access: needs human approval before merge (AGENTS.md).

## Context

Workflows and modules must call outside systems (shop APIs, payment and messaging providers, mail
servers) without the platform knowing any provider, and without anyone being able to point a
request at internal systems (server-side request forgery) or read stored credentials.

## Decision

1. **Connections are workspace data** (`ew.connections`) of two protocol kinds: `http` (a base URL
   and an auth scheme: none, bearer, basic, header or query key) and `smtp`. No provider is coded
   into the platform. SMS, WhatsApp, payment and tax providers come from marketplace modules
   (WP-22) whose plugins use the workspace's connections.
2. **Secrets** are sealed with `@ew/platform/secrets` (AES-256-GCM, bound to workspace and key),
   write-only through the API, merged on update, and added to requests only inside the client.
   Managing connections is its own capability, `manageConnections`.
3. **One guarded way out** (`safeRequest`, also used to vet SMTP hosts): https only; the host is
   resolved and every private, loopback, link-local (cloud metadata), CGNAT, documentation,
   multicast and reserved address is refused, in IPv4, IPv6, IPv4-mapped and NAT64 forms; the
   socket connects to a vetted address (no DNS rebinding), trying the next vetted address when one
   is unreachable (broken IPv6 routes are common); redirects are vetted again and drop
   credentials across hosts; paths cannot leave the connection's base URL; callers cannot set the
   headers the connection owns; time and response size are capped. A development switch allows
   private addresses and plain http; it is refused in production.
4. **Workflow steps** `httpRequest` and `sendEmail` use connections. Retries send the same
   `Idempotency-Key` and `Message-ID` (derived from run and step), so receivers that honour them
   act once. Error answers fail the run unless the step sets `failOnError: false`.
5. **Plugins** call `ew_http` only for extension points that declare `network: true`, only to the
   workspace's own connections, through the same guard.

## Consequences

- Outbound calls are at-least-once; exactly-once depends on the receiver honouring the keys.
- Existing workspaces' owner and admin roles were created before `manageConnections` existed;
  before production, add a migration step that refreshes the starter roles' grants.
