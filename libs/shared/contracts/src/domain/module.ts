import { z } from 'zod';
import { moduleKeySchema, semverSchema } from './change-set';
import { layerEntrySchema, type Layer, type LayerEntry } from './metadata';

/**
 * Module tiers. Every module uses the same packaging and install path; only trust differs.
 * - system:   always installed, cannot be removed (core objects). Signed by us.
 * - official: first-party marketplace modules (ledger, payroll, ...). Signed and reviewed, so trusted
 *             TypeScript server code is allowed.
 * - partner:  third-party and community modules. Metadata, calculation models and flows only, plus Wasm at
 *             released extension points. No server code.
 */
export const MODULE_TIERS = ['system', 'official', 'partner'] as const;
export type ModuleTier = (typeof MODULE_TIERS)[number];

/**
 * Released extension points: where a module's Wasm may run, and the contract of each. Input and
 * output are JSON. Plugins are sandboxed: no files, no network, bounded memory and time; they see
 * the platform only through scoped host functions (log, evaluate a model, read declared objects).
 * - record.validate: on create and update; output { errors: [{ field?, message }] }.
 * - record.prepare: before create and update; output { values: {...} } to set on the record.
 * - workflow.step: a step type for workflows; output any JSON.
 */
export const EXTENSION_POINTS = ['record.validate', 'record.prepare', 'workflow.step'] as const;
export type ExtensionPoint = (typeof EXTENSION_POINTS)[number];

export const MAX_EXTENSION_MEMORY_MB = 64;
export const MAX_EXTENSION_TIMEOUT_MS = 5000;

export const moduleExtensionsSchema = z
  .object({
    /** The Wasm file in the module package (an Extism plugin). */
    file: z.string().regex(/^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*\.wasm$/),
    /** SHA-256 of the file, hex: the host refuses any other bytes. */
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    limits: z
      .object({
        memoryMb: z.number().int().min(1).max(MAX_EXTENSION_MEMORY_MB).default(16),
        timeoutMs: z.number().int().min(10).max(MAX_EXTENSION_TIMEOUT_MS).default(1000),
      })
      .strict()
      .default({ memoryMb: 16, timeoutMs: 1000 }),
    points: z
      .array(
        z
          .object({
            /** Stable id, unique in the module; workflows name it as "<module>.<id>". */
            id: z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
            point: z.enum(EXTENSION_POINTS),
            /** The plugin function to call. */
            export: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
            /** record.*: the object it runs for. */
            object: z
              .string()
              .regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/)
              .optional(),
            label: z.string().max(120).optional(),
            /** Objects it may read through the host (with the caller's access). */
            reads: z
              .array(z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/))
              .max(20)
              .default([]),
            /** May call the workspace's web API connections through the ew_http host function. */
            network: z.boolean().default(false),
          })
          .strict()
          .refine(
            (x) => (x.point === 'workflow.step') === (x.object === undefined),
            'record.* points name an object; workflow.step does not',
          ),
      )
      .min(1)
      .max(50),
  })
  .strict();
export type ModuleExtensions = z.infer<typeof moduleExtensionsSchema>;

/** Types of event payload fields: the logic engine's value types, so formulas can read them. */
export const EVENT_FIELD_TYPES = ['text', 'number', 'bool', 'date', 'datetime', 'money'] as const;
export type EventFieldType = (typeof EVENT_FIELD_TYPES)[number];

/**
 * An event a module publishes: a versioned contract. A version's meaning never changes; a breaking
 * change is a new version. Its full type is "<module key>.<name>", so a module can only publish
 * events in its own name.
 */
export const moduleEventSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
    version: z.number().int().min(1).max(999),
    description: z.string().max(500).optional(),
    payload: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/), z.enum(EVENT_FIELD_TYPES)),
  })
  .strict();
export type ModuleEvent = z.infer<typeof moduleEventSchema>;

/** A reference to a module event: "<module>.<name>@<version>", such as "fixture-calc.quoteReady@1". */
export const moduleEventRefSchema = z.string().regex(/^[a-z][a-z0-9-]{1,39}\.[a-z][a-zA-Z0-9]{0,39}@[1-9]\d{0,2}$/);

/** The full type of a module's event, as it travels on the event bus. */
export function moduleEventType(moduleKey: string, name: string): string {
  return `${moduleKey}.${name}`;
}

/** Split "<module>.<name>@<version>" into its parts. */
export function parseModuleEventRef(ref: string): { module: string; name: string; type: string; version: number } | undefined {
  const m = /^([a-z][a-z0-9-]{1,39})\.([a-z][a-zA-Z0-9]{0,39})@([1-9]\d{0,2})$/.exec(ref);
  if (!m) return undefined;
  const [, module = '', name = ''] = m;
  return { module, name, type: moduleEventType(module, name), version: Number(m[3]) };
}

/** A module event as the platform knows it: which module publishes it, and its contract. */
export interface ModuleEventContract extends ModuleEvent {
  readonly module: string;
  readonly type: string;
}

/** The payload of a module event as the logic engine sees it (all fields may be empty). */
export function eventEngineType(payload: Readonly<Record<string, EventFieldType>>): { record: Record<string, string> } {
  // Date-times travel as ISO text, as record fields do.
  return { record: Object.fromEntries(Object.entries(payload).map(([k, t]) => [k, t === 'datetime' ? 'text' : t])) };
}

/** Where a module sits in the catalog (Settings > Modules); a module names one or two. */
export const MODULE_CATEGORIES = [
  'finance',
  'sales',
  'operations',
  'people',
  'property',
  'industry',
  'reporting',
  'integrations',
  'tools',
] as const;
export type ModuleCategory = (typeof MODULE_CATEGORIES)[number];

export const moduleManifestSchema = z.object({
  key: moduleKeySchema,
  name: z.string().min(1).max(120),
  version: semverSchema,
  tier: z.enum(MODULE_TIERS),
  description: z.string().max(2000),
  /** One short line shown under the name in the module catalog. */
  summary: z.string().max(120).optional(),
  publisher: z.string().min(1).max(120),
  /** Catalog sections it belongs to. */
  categories: z.array(z.enum(MODULE_CATEGORIES)).min(1).max(2).optional(),
  /**
   * How the module looks in the catalog. `icon` names one of the platform's module icons and
   * `accent` is its colour; `logo` (square) and `banner` (wide) are PNG, JPEG or WebP images as
   * data URLs. Without them the catalog draws the module from its icon, accent and name.
   */
  icon: z
    .string()
    .regex(/^[a-z][a-z0-9-]{1,40}$/)
    .optional(),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  logo: z
    .string()
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/)
    .max(140_000)
    .optional(),
  banner: z
    .string()
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/)
    .max(400_000)
    .optional(),
  /** Other modules this one needs, with semver ranges ("^1.0.0"). */
  requires: z.record(moduleKeySchema, z.string().min(1)).default({}),
  /** Contracts it provides to others (e.g. "ledger.posting@1"). */
  provides: z.array(z.string().regex(/^[a-z][a-z0-9.-]*@\d+$/)).default([]),
  /**
   * Events it publishes, declared as data so any tier can publish them, and events of modules it
   * requires that it listens to, as "<module>.<name>@<version>".
   */
  events: z
    .object({
      publishes: z.array(moduleEventSchema).max(100).default([]),
      subscribes: z.array(moduleEventRefSchema).max(100).default([]),
    })
    .default({ publishes: [], subscribes: [] }),
  /** Wasm at released extension points (any tier; the only code a partner module may ship). */
  extensions: moduleExtensionsSchema.optional(),
});
export type ModuleManifest = z.infer<typeof moduleManifestSchema>;
/** A manifest as a module author writes it: fields with defaults may be left out. */
export type ModuleManifestInput = z.input<typeof moduleManifestSchema>;

export const moduleLayerSchema = z.array(layerEntrySchema);

/** The metadata layer a module contributes, in the shape the layering engine resolves. */
export function layerOf(manifest: Pick<ModuleManifest, 'key' | 'version'>, entries: readonly LayerEntry[]): Layer {
  return { id: `module:${manifest.key}`, kind: 'module', module: manifest.key, version: manifest.version, entries: [...entries] };
}
