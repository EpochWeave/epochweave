import type { Layer } from '@ew/shared/contracts';
import { modelPropsSchema } from '@ew/shared/contracts';
import { resolveLayers } from '@ew/platform/layering';
import type { Engine, ModelDefinition, ModelElement } from '@ew/kernel';
import { inForceOn, latestInForce } from '../domain/effective';
import type { ModelHandle, ModelsPort, ModuleContext } from './context';

/**
 * Build the context a module runs with, from the workspace's resolved layer stack.
 * The platform's module host uses this; module tests use it through the real install path.
 */
export function createModuleContext(params: { tenantId: string; layers: readonly Layer[]; engine: Engine }): ModuleContext {
  const { components } = resolveLayers(params.layers);
  const handles: ModelHandle[] = [];
  for (const c of components.values()) {
    if (c.type !== 'model') continue;
    const parsed = modelPropsSchema.safeParse(c.props);
    if (!parsed.success) continue; // invalid models never get this far: the change pipeline rejects them
    const props = parsed.data;
    if (props.enabled === false) continue;
    const definition: ModelDefinition = {
      ...(props.outputs ? { outputs: props.outputs } : {}),
      elements: props.elements as unknown as ModelElement[],
    };
    handles.push({
      id: c.id,
      name: props.name,
      group: props.group,
      purpose: props.purpose,
      effectiveFrom: props.effectiveFrom,
      effectiveTo: props.effectiveTo,
      definedBy: c.definedBy,
      layers: params.layers.filter((l) => l.entries.some((e) => e.id === c.id)).map((l) => l.id),
      definition,
      inputNames: definition.elements.filter((e) => e.kind === 'input').map((e) => e.name),
      evaluate: (input, options) => params.engine.evaluate(definition, input, options),
      test: () => params.engine.test(definition),
    });
  }
  const inGroup = (group: string): ModelHandle[] => handles.filter((h) => h.group === group);
  const models: ModelsPort = {
    inForce: (group, date) => inForceOn(inGroup(group), date),
    versionInForce: (group, date) => latestInForce(inGroup(group), date),
    byId: (id) => handles.find((h) => h.id === id),
  };
  return { tenantId: params.tenantId, models };
}
