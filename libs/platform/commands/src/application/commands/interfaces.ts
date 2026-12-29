import { z } from 'zod';
import { interfaceKeySchema, interfaceProblems, interfaceUseSchema, type FieldProps, type InterfaceManifest } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand } from '../../domain/command';

/** Published interfaces (implemented by @ew/runtime/registry, ADR 0051). */
export interface InterfacesPort {
  published(): Promise<readonly { readonly manifest: InterfaceManifest; readonly publisher: string; readonly label: string }[]>;
  load(key: string, version: string): Promise<{ readonly manifest: InterfaceManifest }>;
}

const version = z.string().regex(/^\d+\.\d+\.\d+$/, 'is a version like 1.2.0');

export function interfaceCommands(deps: { interfaces: InterfacesPort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'interfaces.available',
      title: 'Interfaces',
      description: 'Published interfaces a screen can be drawn with: what each needs, its choices, and what people can send from it.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Builder > Interfaces', ai: true },
      input: z.object({}),
      handler: () => deps.interfaces.published(),
    }),
    defineCommand({
      name: 'interfaces.get',
      title: 'An interface',
      description: 'One version of an interface: what it needs, its choices, and what people can send from it.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Screen > Match fields', ai: true },
      input: z.object({ key: interfaceKeySchema, version }),
      handler: async (_ctx, i) => (await deps.interfaces.load(i.key, i.version)).manifest,
    }),
  ];
}

/** Refuse a screen whose interface is unknown, or whose needs are not met by the fields matched to them. */
export async function checkInterfaceUse(
  interfaces: InterfacesPort,
  components: readonly { readonly type: string; readonly props: Readonly<Record<string, unknown>> }[],
  input: unknown,
): Promise<void> {
  const parsed = interfaceUseSchema.safeParse(input);
  if (!parsed.success)
    throw new DomainError('VALIDATION_FAILED', parsed.error.issues.map((x) => `interface.${x.path.join('.')} ${x.message}`).join('; '));
  const { manifest } = await interfaces.load(parsed.data.key, parsed.data.version);
  const fieldsOf = (object: string): FieldProps[] =>
    components.flatMap((c) => (c.type === 'field' && c.props['object'] === object ? [c.props as unknown as FieldProps] : []));
  const problems = interfaceProblems(manifest, parsed.data, fieldsOf);
  if (problems.length > 0) throw new DomainError('VALIDATION_FAILED', problems.join('; '), { problems });
}
