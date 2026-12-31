import type { Engine } from '@ew/kernel';
import type { AiGateway, DirectModel } from '@ew/platform/ai-gateway';
import type { GraphqlPlan, McpTool } from '@ew/platform/api-gen';
import type { AccessControl, RelationshipStore } from '@ew/platform/authz';
import type { CommandBus, CommandRegistry, AnyCommand, CommandAccess, CommandContext, MetadataPipeline } from '@ew/platform/commands';
import type { ConnectorRuntime, OAuthApp } from '@ew/platform/connections';
import { type RecordRepository, type ObjectModel, type ExchangeRates, type RateProvider } from '@ew/platform/data';
import type { EventBus } from '@ew/platform/events';
import type { FileService, ObjectStore, S3Settings } from '@ew/platform/files';
import type { IdentityService, Mailer, OidcSignOn, OidcProvider } from '@ew/platform/identity';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { SecretBox } from '@ew/platform/secrets';
import type { StaffService } from '@ew/platform/staff';
import type { TenantDatabase, WorkspaceSettingsStore } from '@ew/platform/tenancy';
import type {
  Announcements,
  ConsoleAccounts,
  ConsoleConnectors,
  ConsoleInterfaces,
  OperatorConsole,
  PlatformOperations,
  PlatformSwitches,
} from '@ew/runtime/console';
import type { RecordRules } from '@ew/runtime/flows';
import type { ConnectorRegistry, InterfaceRegistry, ModuleRegistry } from '@ew/runtime/registry';
import type { WorkflowEngine, WorkflowTriggers } from '@ew/runtime/workflows';
import type { LayerEntry, ModuleManifest, ScenarioInput, ScenarioResult } from '@ew/shared/contracts';
import type { Clock } from '@ew/shared/utils';
import type { GraphQLSchema } from 'graphql';
import type { ExtensionDeps, InstalledExtension } from '../extensions';
import type { Recalculations } from '../saving/recalculations';
import type { AssistantThreads } from '../workspace/assistant-threads';
import type { Housekeeping } from '../workspace/housekeeping';
import type { WorkspaceLifecycle } from '../workspace/lifecycle';
import type { SampleData } from '../workspace/sample-data';

export interface WorkspaceView {
  readonly version: number;
  readonly components: ReadonlyMap<string, ResolvedComponent>;
  readonly models: ReadonlyMap<string, ObjectModel>;
  readonly modules: ReadonlyMap<string, string>;
  /** Extensions of the installed modules (Wasm at extension points). */
  readonly extensions: readonly InstalledExtension[];
  /** Status flows and validation models of this metadata version. */
  readonly rules: RecordRules;
  readonly graphql: GraphqlPlan & { readonly schema: GraphQLSchema };
}

/** Everything the API and the worker need, wired once. Framework-free so it can be tested and reused. */
export interface Platform {
  readonly db: TenantDatabase;
  /** Delivers record and module events to their handlers (workflow triggers included). */
  readonly events: EventBus;
  readonly workflows: WorkflowEngine;
  /** Schedules and webhooks of workflows. */
  readonly triggers: WorkflowTriggers;
  /** Connectors (ADR 0038): connections to described services, their actions and triggers. */
  readonly connectors: ConnectorRuntime;
  /** The connector registry (ADR 0039): drafts, uploads, tests, review and OAuth apps. */
  readonly connectorRegistry: ConnectorRegistry;
  /** Connectors in the operator console (ADR 0039). */
  readonly consoleConnectors: ConsoleConnectors;
  /** The interface registry (ADR 0051): uploads, review and the code screens are drawn with. */
  readonly interfaces: InterfaceRegistry;
  readonly consoleInterfaces: ConsoleInterfaces;
  readonly settings: WorkspaceSettingsStore;
  /** Exchange rates: lookups, workspace rates, and the shared rates the worker fetches. */
  readonly rates: ExchangeRates;
  /** Fetch published rates for every currency in use (the worker calls this daily). */
  refreshRates(): Promise<{ stored: number; failed: string[] }>;
  readonly access: AccessControl;
  /** The module marketplace's registry: publishers, uploads, review (ADR 0030). */
  readonly marketplace: ModuleRegistry;
  readonly identity: IdentityService;
  /** Staff accounts of the operator console (ADR 0031). Used by the console's API only. */
  readonly staff: StaffService;
  /** The operator console's services (ADR 0031). */
  readonly console: OperatorConsole;
  /** Customer accounts in the console: find, end sessions, reset two-factor, lock (ADR 0034). */
  readonly accounts: ConsoleAccounts;
  /** Switches, announcements and health in the console (ADR 0034). */
  readonly operations: PlatformOperations;
  /** Features staff can turn off for the platform or one workspace (ADR 0034). */
  readonly switches: PlatformSwitches;
  /** Notices for every signed-in customer (ADR 0034). */
  readonly announcements: Announcements;
  /** Workspace deletion with a waiting period, and full exports (ADR 0034). */
  readonly lifecycle: WorkspaceLifecycle;
  /** Delivered events and expired sign-in steps, deleted once they are old (ADR 0064). */
  readonly housekeeping: Housekeeping;
  /** Sample records for demos (ADR 0045); the worker carries out what the commands request. */
  readonly sampleData: SampleData;
  /** Existing records worked out again after a calculation changed (ADR 0048). */
  readonly recalculations: Recalculations;
  /** Send the day's reminders where the morning has come; returns how many workspaces had their turn. */
  remind(): Promise<number>;
  /** Files and photos of records (ADR 0046); the worker calls `tick`. */
  readonly files: FileService;
  /** Records without permission checks: for exports the caller has already allowed. */
  readonly records: Pick<RecordRepository, 'titles'>;
  /**
   * Why the workspace is suspended, or null. Cached for ten seconds per workspace, so a suspension
   * reaches every process within that time (at once in the process that made it).
   */
  workspaceSuspended(tenantId: string): Promise<{ readonly at: string; readonly reason: string } | null>;
  /** Single sign-on, when the operator configured providers (ADR 0027). */
  readonly oidc: OidcSignOn | null;
  /** The platform's mail for account messages (password resets). */
  readonly mailer: Mailer;
  readonly bus: CommandBus;
  readonly registry: CommandRegistry;
  readonly ai: AiGateway;
  /** The tools an AI app is offered in a workspace, by what its role allows. */
  readonly mcpTools: (access: CommandAccess) => Promise<McpTool[]>;
  readonly openApi: Record<string, unknown>;
  /** The workspace's resolved objects and GraphQL schema, cached per metadata version. */
  workspace(tenantId: string): Promise<WorkspaceView>;
  close(): Promise<void>;
}

export interface PlatformParams {
  /** For work that spans workspaces: past row-level security, on the platform's own tables only. */
  readonly systemUrl: string;
  readonly appUrl: string;
  /** Who makes and changes tables: the schema service, or this process with the owner's login (development, tests). */
  readonly schema: { readonly url: string; readonly token: string } | { readonly ownerUrl: string };
  readonly registryDir: string;
  /** Signs approved marketplace versions (the operator console's API only). Processes that only install give the public key. */
  readonly registrySigningKey?: string;
  /** The registry's public key, for processes that install marketplace packages but never approve (the API and the worker). */
  readonly registryPublicKey?: string;
  readonly openFga:
    { readonly apiUrl: string; readonly storeName: string; readonly apiToken?: string } | { readonly store: RelationshipStore };
  readonly clock?: Clock;
  readonly engine?: Engine;
  /** Where extension log lines go. */
  readonly extensionLog?: ExtensionDeps['log'];
  /** S3-compatible storage for files, or a ready store. Without it, files cannot be added. */
  readonly files?: S3Settings | { readonly store: ObjectStore };
  /** Seals secrets at rest (webhook and connection secrets, two-factor keys). Without it those are refused. */
  readonly secrets?: SecretBox;
  /** Sign-on providers and where they send people back (`<redirectBase>/<provider id>`). */
  readonly oidc?: {
    readonly providers: readonly OidcProvider[];
    readonly redirectBase: string;
    readonly fetch?: ConstructorParameters<typeof OidcSignOn>[4];
  };
  /** Where the customer web app is served, for links in account emails sent by staff. */
  readonly webUrl?: string;
  /** Account mail; without it messages are only logged. */
  readonly mailer?: Mailer;
  /** Development and tests only: let connections reach private addresses and plain http. */
  readonly allowPrivateNetworks?: boolean;
  /** Platform connectors: a folder of connector JSON files (ADR 0038). Default: none. */
  readonly connectorsDir?: string;
  /** The platform's own OAuth apps by connector key, from the environment (CONNECTOR_OAUTH_APPS). */
  readonly oauthApps?: Readonly<Record<string, OAuthApp>>;
  /** Tests and evals: answer every model call with this instead of the workspace's provider. */
  readonly aiModel?: DirectModel;
  /** Hears why an answer of the model was asked for again. */
  readonly onAiRefused?: (purpose: string, reasons: readonly string[]) => void;
  /** Where published exchange rates come from; null turns fetching off. Default: Frankfurter. */
  readonly rateProvider?: RateProvider | null;
  /**
   * More commands, given the platform's services. The apps register the AI composer's commands
   * here, because platform and runtime code may not depend on the composer (ADR 0016).
   */
  readonly commands?: (services: PlatformServices) => readonly AnyCommand[];
}

/** Services commands outside the platform (the composer) build on. */
export interface PlatformServices {
  readonly pipeline: MetadataPipeline;
  readonly ai: AiGateway;
  /**
   * Check a change set and run scenarios on the metadata it would produce, in memory. Without a
   * valid candidate (the change set has errors) no scenario runs.
   */
  readonly scenarios: (
    tenantId: string,
    changeSet: unknown,
    scenarios: readonly ScenarioInput[],
  ) => Promise<{ report: unknown; results: ScenarioResult[] }>;
  /**
   * The assistant's commands (ADR 0037): those marked `ai: true`; reads run as a person; inputs
   * checked against a command's schema; and changes a person confirmed, run as them.
   */
  readonly commands: {
    catalog(): readonly {
      name: string;
      title: string;
      description: string;
      input: Record<string, unknown>;
      readOnly: boolean;
      destructive: boolean;
    }[];
    run(ctx: CommandContext, name: string, input: unknown): Promise<unknown>;
    check(name: string, input: unknown): string | undefined;
    /**
     * How a proposed change reads on its confirmation card: the command's title and mark, or what
     * its preview says for this input. Throws a DomainError when the input would not run.
     */
    preview(ctx: CommandContext, name: string, input: unknown): Promise<{ title: string; destructive: boolean }>;
    act(ctx: CommandContext, name: string, input: unknown): Promise<unknown>;
  };
  readonly newId: () => string;
  /** Each person's conversations with the assistant. */
  readonly assistantThreads: AssistantThreads;
  readonly now: () => Date;
  /** Modules on offer and what each adds, so the composer can propose installing them. */
  readonly modules: {
    available(): Promise<readonly ModuleManifest[]>;
    load(key: string, version: string): Promise<{ readonly manifest: ModuleManifest; readonly layer: readonly LayerEntry[] }>;
  };
}
