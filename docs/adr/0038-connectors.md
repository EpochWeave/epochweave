# 0038. Connectors: services described as JSON, connected per workspace, used by workflows and the assistant

Date: 2026-12-26. Status: accepted, pending human review (owner's direction 2026-12-26: "build the
block that will let us create connectors", "connector definitions will be JSON or whichever way
you figure it out"; spec: docs/specs/connectors.md). Touches secrets, outbound network access and
permissions: needs human approval before merge (AGENTS.md).

## Context

Connections (ADR 0014) give a workspace a guarded way to call a web API, but every workflow step
had to spell out paths, bodies and sign-in itself, and the assistant could not use outside
services at all. The owner wants many services (M-Pesa, Slack, Google, project tools, anything
with an API) usable from workflows and by the assistant, with people entering their own details
and testing them, and APIs convertible into connectors. Products that reached hundreds of working
integrations describe most of them as data over HTTP and keep code for the rare exceptions; sign-in
is solved once by the platform; the same description serves automation and AI tools.

## Decisions

1. **A connector is data, not a module and not code.** One JSON definition (details, logo, fields,
   environments, sign-in, permissions, actions, triggers, test) checked by a zod schema in
   `@ew/shared/contracts`. Modules are business setup installed per workspace; connectors are
   shared plumbing whose OAuth apps live at platform level, so they are their own kind. Platform
   connectors ship as JSON files in `connectors/` (none yet); a workspace may write or import its
   own (`ew.connectors`). A module may later depend on a connector. There is no code in a
   connector: everything it does is a declared request, so a definition cannot reach anything the
   network guard refuses.
2. **Templates, not scripts.** Values in requests are `{{ expression }}` templates with paths, `+`,
   `??` and a fixed list of functions (base64, dates, encoding). They are parsed and checked at
   save, so a typo is an error before anything runs. Covers token exchanges and signed values such
   as M-Pesa's password without a scripting language.
3. **Sign-in is the platform's job.** Kinds: none, API key, bearer, basic, OAuth 2 (authorization
   code with PKCE, client credentials) and token exchange. Secret fields and tokens are sealed with
   the secret box in the connection row (tokens in their own column, so refreshing does not change
   the connection's version). Platform OAuth apps come from the environment
   (`CONNECTOR_OAUTH_APPS`); a workspace may use its own app instead. The OAuth redirect lands on
   the web app, which finishes with a command, so the state is checked against the signed-in
   person as well as the workspace (the same shape as single sign-on).
4. **Permissions are chosen when connecting.** A definition lists permissions with descriptions
   (and OAuth scopes); the person picks them; an action outside them does not run. Security
   reviews by providers are not a gate now (owner, 2026-12-26).
5. **One description, three uses.** Actions are workflow steps (`connectorAction`), assistant
   commands (`connections.read` for reads, `connections.act` for writes, confirmed by the person
   with a card titled by the action through a new command `preview` hook), and "Try" in settings.
   Triggers are workflow triggers (`connector`), polled by the worker or received at a secret
   webhook address. Running actions directly needs a new capability, `useConnections`.
6. **APIs import into connectors.** OpenAPI 3 and Swagger 2 documents become draft definitions the
   person trims and edits; the definition is then ordinary data.
7. **Two small workflow additions make the owner's examples work end to end.** An `aiAgent` step
   writes text with the workspace's model (it was reserved for later), and `workflows.save` lets the
   assistant propose a whole workflow, run through the change pipeline once the person confirms.

## Consequences

- New services cost a JSON file and a test, not platform code. A service that needs more than
  declared requests (binary uploads, streaming, unusual signing) waits for a new template function
  or request option, added generically with tests.
- Poll triggers cost one request per trigger per interval; the interval has a floor of one minute.
- Webhooks are not registered with the service automatically yet: the person copies the address.
- Existing workspaces' Member roles were saved before `useConnections`; owners add it from Roles.
