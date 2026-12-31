# Connectors

How a service such as M-Pesa, Slack or Google Sheets is described, connected and used. Decisions:
[ADR 0038](../adr/0038-connectors.md) and [ADR 0039](../adr/0039-published-connectors.md).

## Why

Workspaces need to use the services they already pay for (M-Pesa, Slack, Google Sheets, a
project tool, their own back office) from workflows and from the assistant: "post this week's
sales summary to #sales", "send an STK push when an invoice is approved", "start a workflow when
a row is added". Until now the only way was a generic web API connection plus a hand-written
`httpRequest` step: every person had to know the API's paths, bodies and sign-in.

This package adds the block that services are described with, not the services themselves. A
**connector** is a JSON description of one service: its details and logo, what a person enters
to connect, how requests are signed in, the permissions it asks for, its actions and its
triggers. Connectors written once can then be connected by any workspace in a form, used as
workflow steps and triggers, and used by the assistant.

## Words

- **Connector**: the description of a service (definition, JSON). Published connectors come from
  the connector registry: written by EpochWeave staff in the console or uploaded by marketplace
  publishers, tested and approved in the console (ADR 0039). Installs without a console can also
  load `connectors/*.json`. Workspace connectors (`ew.connectors`) are written by a workspace for
  its own use, only where staff turned on the `workspaceConnectors` switch.
- **Connection**: a workspace's own connected account for a connector (`ew.connections`, kind
  `connector`), such as "Sales team Slack" or "M-Pesa till 123456". It holds the values the
  person entered, the chosen environment and permissions, and the sign-in tokens.
- **Action**: one thing a connector does (read or write), with typed inputs and outputs.
- **Trigger**: something in the service that starts a workflow: checked on a timer (poll) or sent
  to us (webhook).

## The definition

One JSON document, checked by `connectorDefinitionSchema` (`@ew/shared/contracts`). Format
version `schema: 1`.

| Part           | What it holds                                                                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Details        | `key`, `version` (semver), `name`, `summary`, `description`, `category`, `logo` (an image data URL up to 150 KB, or an https URL), `accent` colour, `website`, `docs`                       |
| Where          | `baseUrl` (a template, so it can use what the person entered), or `environments` (such as Sandbox and Production, each with its base URL), plus `hosts`: other https hosts actions may call |
| Fields         | What a person enters when connecting: text, number, select, boolean, or `secret` (sealed, never shown again)                                                                                |
| Sign-in (auth) | `none`, `apiKey` (header or query), `bearer`, `basic`, `oauth2` (authorization code with PKCE, or client credentials), `tokenExchange` (a request that returns a token, as M-Pesa does)     |
| Permissions    | What the connector may do, each with a label and description and, for OAuth, the scopes it needs. The person picks them when connecting; required ones are always on                        |
| Actions        | Inputs, computed values (`vars`), the request (method, path, query, headers, body), how to read the answer (`output`), pages (`paginate`), and where error messages are                     |
| Triggers       | `poll` (a request, where the items are, their id, how often) or `webhook` (where the items are, an event filter, an optional signature check and an optional reply such as a challenge)     |
| Test           | A request that proves the connection works; without it, a token exchange or a GET of the base URL                                                                                           |

### Templates

Strings in a definition may contain `{{ expression }}`. Expressions read values and call a fixed
set of functions; they cannot run code or reach anything else.

- Values: `fields.<key>` (what the person entered, secrets included), `input.<key>` (the action's
  input), `vars.<key>`, `auth.token`, `connection.environment`, and in triggers `item`, `body`,
  `headers['x-name']`, `state.lastPolledAt`.
- Operators: `+` joins text, `??` gives a fallback when a value is missing.
- Functions: `base64`, `base64url`, `urlencode`, `lower`, `upper`, `trim`, `json`, `string`,
  `number`, `join(list, sep)`, `now(format?, timeZone?)`, `formatDate(value, format, timeZone?)`,
  `uuid()`.
- A string that is exactly one expression keeps the value's type (a number stays a number, an
  object stays an object). A value that comes out missing removes its query key, header or body
  property, so optional inputs need no special handling.
- `connectors.check` reads every template and refuses unknown names, such as `input.amout` when
  the action has no such input.

M-Pesa's STK push password, for example, is
`{{ base64(fields.shortcode + fields.passkey + vars.timestamp) }}` with
`vars.timestamp = {{ now('yyyyMMddHHmmss', 'Africa/Nairobi') }}`.

### Importing an API

`connectors.import` turns an OpenAPI 3 or Swagger 2 document (JSON or YAML, pasted or fetched
from a URL through the network guard) into a draft definition: details from `info`, base URL
from `servers`, sign-in and permissions from the security schemes (OAuth scopes become
permissions), one action per operation (GET is a read, DELETE is destructive), inputs from
path, query and header parameters and from the JSON body's top-level properties (local `$ref`s
resolved), and outputs from the success response's top-level properties. The person picks which
operations to keep (up to 300), then edits the draft like any connector.

## Publishing (ADR 0039)

- **Staff** (`connectors.manage`: owner and reviewer roles) open Connectors in the console: write a
  connector, import an API description, or add a connector file, as a draft version. The editor
  checks it as they type. They set the connector's OAuth app (client id and a sealed secret).
- **Testing**: the console runs the draft's test, or one of its actions, against the real service
  with credentials typed for that test only (sign-in connectors take a pasted access token).
  Nothing but the result, the time and who ran it is kept.
- **Publishing**: a staff draft with a passing test of that exact version is published: the
  registry signs it and every workspace can connect it. Changing a draft clears its test.
- **Developers**: a marketplace publisher's member signs a package with `ew-module connector pack` and
  uploads it with `ew-module connector publish` (their publishing token). It waits in the console's
  queue; staff test it and approve or reject it with a reason. Approved and pulled versions work
  like modules': pulled ones keep working for connections that use them.
- **Versions** (ADR 0040): each workflow step and connector trigger records the connector version it
  was made with and keeps running it; a newer version is offered per step ("Update this step").
  Connections hold only the sign-in.
- Every staff action takes a reason and is written to the staff log.
- **Self-hosting**: the console ships with the platform. Operators add connector files, test and
  publish them with their own registry key, and set their own OAuth apps.

## Connecting

1. Settings > Connections > Add connection lists platform and workspace connectors (and the
   generic web API and mail server kinds).
2. The connect form is generated from the definition: a name, the environment, the fields, the
   permissions (each with what it allows), and for OAuth either the platform's app or the
   workspace's own client id and secret.
3. Saving stores the connection. Secret fields are sealed (AES-256-GCM, bound to the workspace
   and connection) and never come back out.
4. OAuth (authorization code): "Sign in with <name>" sends the person to the service with PKCE, a
   one-time state bound to the workspace, the connection and the person, and the scopes of the
   chosen permissions. The service sends them back to the web app (`/oauth/callback`), which
   finishes with `connections.completeSignIn`; the platform exchanges the code and seals the
   tokens. Tokens refresh before they expire, and once more after a 401.
5. Client credentials and token exchange get their token on first use and keep it, sealed, until
   it expires.
6. Test runs the definition's test.

The platform's OAuth apps are set in the console (sealed in the database), or for installs without
a console in `CONNECTOR_OAUTH_APPS` (JSON keyed by connector key with `clientId` and
`clientSecret`); never in code. Without one, the connect form asks for the workspace's own app.

## Using a connection

- **The step panel** (ADR 0040): adding a step opens a side panel with search, built-in steps and
  apps with their logos. An app shows its triggers first, then its actions grouped by the
  definition's `groups` (such as Message: Send, Read, Delete; Call: Start, End). Apps not yet
  connected are listed; their steps ask for a connection.

- **Workflows**: a `connectorAction` step (connection, action, inputs as workflow values, typed
  outputs taken from the action) and a `connector` trigger (connection, trigger, settings, the
  payload fields formulas see). Retries send the same idempotency key. An `aiAgent` step writes
  text from instructions and values with the workspace's model, so "weekly summary to Slack" is a
  schedule, a find or group step, an AI step and a Slack action. It can answer questions about the
  values instead (`questions`: text, number, date, yes or no, or one of some choices), for the steps
  after it to use.
- **Assistant**: `connections.actions` lists what the person's connections can do,
  `connections.read` runs read actions, and `connections.act` proposes a write, which shows a
  confirmation card titled with the connector and action ("Slack: Send a message"), red for
  destructive actions. The assistant can also propose a whole workflow with `workflows.save`, also
  confirmed by the person.
- **Settings**: a connector's page has "Try an action" against one of the workspace's connections.

Actions run only when the connection's chosen permissions include the action's permission.
Running actions directly (assistant, try) needs the new `useConnections` capability (Owner, Admin
and Member get it; anyone who manages connections has it). Workflow steps run as the workflow's
person like every other step. Sandboxes never call outside services.

## Triggers

- `WorkflowTriggers.sync` keeps one row per connector trigger in `ew.workflow_connector_triggers`.
- **Poll**: the worker's connector-poll job runs due triggers (at most every minute; the
  definition's interval, default 5 minutes). The first poll only remembers what is already there.
  New items (by id; the last 1,000 ids are kept) start one run each, at most 50 per poll. Failures
  are kept on the row and retried with back-off.
- **Webhook**: each trigger gets a secret address,
  `POST /v1/hooks/connectors/<workspace>/<token>`. If the definition declares a signature, the
  request must carry it (HMAC-SHA256 over a template such as `v0:{{headers['x-slack-request-timestamp']}}:{{body}}`).
  An event filter skips other events; item ids stop repeated deliveries from starting runs twice;
  a declared reply answers checks such as Slack's URL challenge.
  `workflows.connectorHook` shows the address.

## Not in this package

- The connectors themselves (Slack, Google, M-Pesa...): each is written and published in the
  console.
- Fetching published connectors from EpochWeave's registry into a self-hosted install
  automatically (operators add the files).
- Registering webhooks with the service automatically on save.
- A visual editor for actions and triggers (the definition is edited as JSON with live checks;
  details have a form).
- Code inside connectors. Everything a connector does is a declared request.

## Acceptance

1. A definition with every part passes `connectors.check`; mistakes (unknown template names,
   duplicate keys, an action needing an undeclared permission, a non-https base URL) are
   reported with their place.
2. An OpenAPI 3 document becomes a definition that passes the check, with operations, inputs,
   permissions and outputs as described.
3. A workspace connector is saved, versioned, refused when its key belongs to a platform connector,
   and refused for removal while a connection uses it.
4. A connection with a token exchange connector gets a token once, reuses it, gets a new one when
   it expires, and runs an action whose body uses vars, fields and base64.
5. An OAuth connector completes sign-in with PKCE and state checks (wrong person, reused or
   expired state refused), refreshes an expired token, and retries once after a 401.
6. Actions outside the chosen permissions, inputs that do not fit, and paths to hosts not declared
   are refused; secrets never appear in what commands return.
7. A workflow with a `connectorAction` step calls the service with an idempotency key and later
   steps read its typed outputs; an `aiAgent` step's text reaches the next step.
8. A poll trigger starts one run per new item and none for what existed at the first poll; a
   webhook trigger checks the signature, filters events, ignores repeats and answers a challenge.
9. The assistant reads through `connections.read`, and a write through `connections.act` waits for
   confirmation, titled with the action.
10. In the browser: staff import an API in the console, set the OAuth app, test and publish it; a
    workspace connects it with sign-in, tries an action and uses it in a workflow.
11. A developer's signed upload waits for review; it cannot be approved before a passing test;
    approved, it is offered to workspaces; pulled, existing connections keep working.
12. Workspace connector commands are refused unless the `workspaceConnectors` switch is on for the
    platform or that workspace.
13. The step panel lists an app's triggers, then its actions by group, and search finds an action
    by its app, group or name; picking one adds the step with the newest version.
14. After a newer version is published, a saved step keeps running its own version (also once that
    version is pulled); "Update this step" moves it and says what changes.
