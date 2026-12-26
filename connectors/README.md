# Platform connectors

Each `*.json` file here is one connector every workspace can connect to (ADR 0038, spec
docs/specs/connectors.md). The API and the worker load this folder at start (`CONNECTORS_DIR`);
a file that does not pass `checkConnectorDefinition` stops them, so a broken connector never ships.

To add one:

1. Write the definition (or import the service's OpenAPI description in Settings > Connectors and
   export it), with real permissions, descriptions and a test request.
2. If it signs in with OAuth and the platform should offer one-click sign-in, register an app with
   the service and add its client id and secret to `CONNECTOR_OAUTH_APPS` in each environment.
   Never put them in the file.
3. Add a test against the service's sandbox and open a pull request.

## The library (`library/`)

`library/` holds common connectors (M-Pesa, Slack, Gmail, Jira and others) that are **not**
published from here (ADR 0042). When the operator console's API starts, it adds each one to the
console as a draft (`CONNECTOR_LIBRARY_DIR`), once per key. Staff then set the OAuth app where
there is one, test with a real account and publish as usual. A draft staff delete is not added
again; an untouched draft follows its file when the file changes.

To add one to the library, drop the definition in `library/` with version `1.0.0` and no secret values.
Put its logo in `library/logos/<key>.svg` (SVG only, under 20 KB, no scripts or outside references),
set `"logo": "logos/<key>.svg"`, and note where it came from in `logos/SOURCES.md`. The console
builds the logo into the connector, so nothing is loaded from outside. The library test checks
every file.
