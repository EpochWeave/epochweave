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
