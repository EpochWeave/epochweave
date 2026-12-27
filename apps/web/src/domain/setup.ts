/**
 * Who sees the system's setup (ADR 0043). People who use a finished system, such as a client's
 * staff, see their records, approvals and dashboards; the Builder, modules, connections, AI and
 * workspace settings appear only for those whose role lets them change them. The server enforces
 * the same capabilities; this only keeps screens free of what someone cannot use.
 */
export type Can = (capability: string) => boolean;

/** Changes the system itself: the Builder, Build with AI, the assistant, modules and workspace settings. */
export function changesSetup(can: Can): boolean {
  return can('manageMetadata');
}

/** Has at least one settings page to open. */
export function seesSettings(can: Can): boolean {
  return can('manageMetadata') || can('manageMembers') || can('manageRoles') || can('manageConnections');
}
