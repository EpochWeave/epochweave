# @ew/platform/api-gen

The API of a workspace, generated from its set-up, so that nobody writes an endpoint for a new object.

- `openApi` and `mcpTools` are made from the list of commands. REST and MCP (for AI clients) therefore offer the same things with the
  same checks. An AI client is shown only the tools its role can use, each marked when it may delete or take away.
- `graphqlPlan` makes GraphQL types and queries from the objects of the workspace. GraphQL reads; changes go through `executeCommand`.
