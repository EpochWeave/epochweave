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

export const moduleManifestSchema = z.object({
  key: moduleKeySchema,
  name: z.string().min(1).max(120),
  version: semverSchema,
  tier: z.enum(MODULE_TIERS),
  description: z.string().max(2000),
  publisher: z.string().min(1).max(120),
  /** Other modules this one needs, with semver ranges ("^1.0.0"). */
  requires: z.record(moduleKeySchema, z.string().min(1)).default({}),
  /** Contracts it provides to others (e.g. "ledger.posting@1"). */
  provides: z.array(z.string().regex(/^[a-z][a-z0-9.-]*@\d+$/)).default([]),
  /** Events it publishes and consumes, as "type@version". */
  events: z
    .object({
      publishes: z.array(z.string()).default([]),
      subscribes: z.array(z.string()).default([]),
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
