import type { DomainError } from '@ew/shared/utils';

const WORK = `EpochWeave holds this workspace's records and does its work by rules people set up. The tools offered are those your role may use.
- Start with workspace_settings (currency, time zone) and metadata_resolved with "brief" (the objects, their fields and stages).
- Read a record before you change it: a change needs the version you read.
- Calculated fields, stages and numbers are the system's: change what they follow from, or use records_transition.
- A refusal says which rule stopped it. Tell the person; do not work around it.`;

const BUILD = `To build or extend a system, describe it as a blueprint instead of writing its setup by hand:
1. Set the currency and time zone the person works in with workspace_update, when workspace_settings says otherwise.
2. composer_guide says what can be built and how to describe it. Ask the person about anything that would change the design.
3. composer_preview with "brief" checks and tests the blueprint without storing anything. Correct it until "problems" and the failed tests are
   empty, and until no "remarks" are left that you can answer.
4. Show the person what will be built, and what was asked for and is missing. When they agree, composer_apply builds it.
5. Try it with a few records and compare the amounts with your own sums, then delete them.
To change what is there already, read it with metadata_resolved (one object), look up its shape with metadata_schema, try the change with
metadata_check and make it with metadata_apply. metadata_rollback undoes the last change.`;

/** What an AI app is told when it connects: how to work here, and how to build when it may. */
export function mcpGuide(tools: readonly { readonly name: string }[]): string {
  return tools.some((t) => t.name === 'composer_apply') ? `${WORK}\n\n${BUILD}` : WORK;
}

const MOST_DETAIL = 6000;

/** A refusal with everything an agent needs to do better. */
export function refusalText(e: DomainError): string {
  const { input: _said, ...details } = e.details;
  const more = Object.keys(details).length > 0 ? `\n${JSON.stringify(details).slice(0, MOST_DETAIL)}` : '';
  return `${e.code}: ${e.message}${more}`;
}
