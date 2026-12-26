# Connectors: making, testing and publishing one

A connector describes a service (its sign-in, the fields people enter, its actions and triggers)
as one JSON file. Workspaces only connect: they sign in or paste a key. Connectors reach them
after EpochWeave staff tested and published them in the console, or approved a developer's
upload (ADR 0039). The file's shape is `connectorDefinitionSchema` in `@ew/shared/contracts`; the
spec is [specs/connectors.md](specs/connectors.md).

## For EpochWeave staff (and self-hosted operators)

In the console, **Connectors > New connector**:

1. Write the definition, import an API description (OpenAPI 3 or Swagger 2, pasted or from its
   address), or open a connector file. It is checked as you type; every problem shows with where
   it is.
2. **Save draft**, with a reason. Drafts are seen only in the console.
3. **Test**: enter the fields and keys (or, for sign-in connectors, an access token from the
   service's developer console) and run the test request or an action. What you type is used once
   and not kept. Changing the draft clears its test.
4. **Publish**. Only a version whose current test passed can be published; the registry signs it
   and workspaces see it at once. A connection keeps the version it was made with until its admins
   choose **Update**.
5. For OAuth connectors, **Sign-in app**: make EpochWeave's app at the service, set its redirect
   address to the workspace app's address followed by `/oauth/callback`, and enter the client id
   and secret. The secret is sealed and never shown again.

The console starts with drafts of common connectors (M-Pesa, Slack, Gmail, Google Sheets, Jira,
WhatsApp, Stripe and more) from `connectors/library/`, added when its API starts. They need only
steps 3 to 5: set the sign-in app where there is one, test with a real account, and publish.
Deleting one you don't want keeps it out for good.

Developers' uploads wait under **Waiting for review**: test them the same way, then approve or
reject with a reason the publisher sees. **Pull version** (with an authenticator code) stops new
connections to a version; connections already on it keep working.

Workspaces cannot write their own connectors unless the **Workspace connectors** switch lets
them. Turn it on for everyone under Platform > Switches, or for one client from its More menu
(**Let them write their own connectors**). A client's own setting wins over the platform's either
way: with it on for everyone, **Stop their own connectors** turns it off for that client alone, and
turning it off for everyone leaves the clients turned on one by one. A workspace's connectors are
only that workspace's: no other workspace, the console or the marketplace sees them, and they are
written by members who manage connections. When it is turned off, connectors already made keep
working but cannot be changed.

Self-hosted installs run the same console with their own registry key. Without a console,
connector files in `connectors/` and `CONNECTOR_OAUTH_APPS` still work.

## For marketplace developers

Your publisher, key and publishing token are the same as for modules
([modules.md](modules.md), step 5).

```sh
pnpm ew-module connector validate my-service.json
# Try it against the service; settings.json holds { "fields": {}, "secrets": {}, "accessToken": "" }
# and stays on your machine. --allow-private lets you try a service on localhost.
pnpm ew-module connector test my-service.json --settings settings.json
pnpm ew-module connector test my-service.json --settings settings.json --action send --input '{"to":"+254700000000"}'
pnpm ew-module connector pack my-service.json --key .keys/publisher.key
EW_PUBLISH_TOKEN=ewp_... pnpm ew-module connector publish dist/my-service-1.0.0.ewconn --registry https://api.epochweave.app
```

Group actions and triggers by domain so the step panel lists them the way people look for them:
declare `"groups": [{ "key": "message", "name": "Message" }, { "key": "call", "name": "Call" }]`
and give each action or trigger its `"group"`. Importing an API description groups by its tags.

Each workflow step keeps the version it was made with, so a new version never changes a saved
workflow by itself; people move a step with "Update this step", which lists the inputs and results
you added or removed. Keep action and trigger keys stable between versions.

A connector key belongs to the publisher who first uploaded it. Versions never change: each upload
needs a higher version.
