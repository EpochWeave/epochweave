/**
 * Public API of @ew/platform/api-gen: MCP tools, OpenAPI and GraphQL generated from the command
 * registry and the workspace's resolved objects, so every surface offers the same capabilities.
 */
export { mcpTools, openApi, graphqlSdl, graphqlPlan } from './domain/generate';
export type { McpTool, GraphqlPlan } from './domain/generate';
