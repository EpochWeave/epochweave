/** A person as the platform names them: who asked, who decided. */
export interface Person {
  readonly id: string;
  readonly name: string;
}

/** An approval or form from a workflow, as `workflows.tasks` and `workflows.tasksFor` return it. */
export interface Approval {
  readonly id: string;
  readonly runId: string;
  readonly kind: 'approval' | 'form';
  readonly title: string;
  readonly description?: unknown;
  readonly roles: readonly string[];
  readonly users: readonly string[];
  readonly fields?: readonly { key: string; label: string; type: string; required?: boolean }[];
  readonly status: 'open' | 'done' | 'expired' | 'cancelled';
  readonly result?: Record<string, unknown>;
  readonly createdAt: string;
  readonly dueAt?: string;
  readonly workflow: { readonly id: string; readonly name: string };
  readonly about?: { readonly object: string; readonly id: string; readonly label: string };
  readonly askedBy: Person | null;
  readonly decidedBy: Person | null;
  readonly decidedAt?: string;
  readonly canAnswer: boolean;
}

/** The Approvals tabs, in order, with the filter each asks for. */
export const APPROVAL_TABS = [
  { id: 'waiting', label: 'Waiting on me', empty: 'Nothing waits on your approval.' },
  { id: 'forms', label: 'Forms', empty: 'No form waits on you.' },
  { id: 'asked', label: 'Asked by me', empty: 'Nothing you started is waiting on anyone.' },
  { id: 'decided', label: 'Decided', empty: 'Nothing has been decided yet.' },
] as const;
export type ApprovalTab = (typeof APPROVAL_TABS)[number]['id'];

export const isApprovalTab = (v: string | null): v is ApprovalTab => APPROVAL_TABS.some((t) => t.id === v);

/** What happened to a closed task, in words. */
export function outcome(t: Approval): string {
  if (t.status === 'expired') return 'Nobody answered in time';
  if (t.status === 'cancelled') return 'Cancelled';
  if (t.status === 'open') return 'Waiting';
  if (t.kind === 'form') return 'Filled in';
  return t.result?.['decision'] === 'rejected' ? 'Rejected' : 'Approved';
}

/** A role key as people read it ("stock-manager" → "Stock manager"). */
export function roleName(key: string): string {
  const words = key
    .replace(/[-_.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Who a task waits on, in words: "Approver or Finance", or named people. */
export function waitingOn(t: Approval, names: ReadonlyMap<string, string>, roles: ReadonlyMap<string, string> = new Map()): string {
  const people = t.users.map((u) => names.get(u) ?? 'a former member');
  const asRoles = t.roles.map((r) => roles.get(r) ?? roleName(r));
  const all = [...asRoles, ...people];
  if (all.length === 0) return 'Nobody yet';
  if (all.length === 1) return all[0] ?? '';
  return `${all.slice(0, -1).join(', ')} or ${all.at(-1) ?? ''}`;
}

/** How long ago, short: "40 minutes", "2 hours", "Yesterday", "3 days". */
export function since(at: string, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(at).getTime()) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${String(hours)} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'Yesterday' : `${String(days)} days`;
}

/** How long ago, in a sentence: "2 hours ago", "yesterday", "just now". */
export function ago(at: string, now: Date = new Date()): string {
  const s = since(at, now);
  return s === 'Just now' || s === 'Yesterday' ? s.toLowerCase() : `${s} ago`;
}
