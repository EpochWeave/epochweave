/** What the change pipeline found, in terms a person (or the AI) can act on. */
export type IssueSeverity = 'error' | 'warning' | 'info';

export type IssueCode =
  | 'INVALID_CHANGE'
  | 'INVALID_PROPS'
  | 'DUPLICATE_DEFINITION'
  | 'MISSING_COMPONENT'
  | 'LOCKED_PROPERTY'
  | 'BROKEN_REFERENCE'
  | 'MODEL_INVALID'
  | 'MODEL_EXAMPLE_FAILED'
  | 'MODULE_NOT_AVAILABLE'
  | 'MODULE_STILL_REQUIRED'
  | 'UPGRADE_CONFLICT'
  | 'UPGRADE_NOTICE'
  | 'DESTRUCTIVE'
  | 'ORPHANED_CUSTOMIZATION'
  | 'STORAGE_BLOCKED'
  | 'FLOW_INVALID'
  | 'FLOW_UNREACHABLE'
  | 'WORKFLOW_INVALID'
  | 'WORKFLOW_FORMULA';

export interface Issue {
  readonly severity: IssueSeverity;
  readonly code: IssueCode;
  readonly message: string;
  readonly componentId?: string;
  /** Model element name, when the issue is inside a model. */
  readonly element?: string;
  /** Character range inside the element's formula. */
  readonly span?: readonly [number, number];
  /** "componentId#prop" for upgrade conflicts, the key a resolution uses. */
  readonly conflictKey?: string;
}

export type ComponentChangeKind = 'added' | 'modified' | 'removed';

export interface ComponentChange {
  readonly componentId: string;
  readonly type: string;
  readonly change: ComponentChangeKind;
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
}

export interface ModelCheck {
  readonly componentId: string;
  readonly valid: boolean;
  readonly examples: number;
  readonly examplesPassed: number;
}

export interface ChangeReport {
  /** True when there is no error. Warnings and notices do not block. */
  readonly ok: boolean;
  readonly issues: readonly Issue[];
  readonly diff: readonly ComponentChange[];
  readonly models: readonly ModelCheck[];
  /** Components whose removal loses data; applying needs approveDestructive. */
  readonly destructive: readonly string[];
}
