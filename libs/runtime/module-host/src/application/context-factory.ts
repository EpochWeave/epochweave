import type { Layer } from '@ew/shared/contracts';
import { rulePropsSchema } from '@ew/shared/contracts';
import { resolveLayers } from '@ew/platform/layering';
import {
  describeDecision,
  evaluateDecision,
  parseDecisionModel,
  rulesInForce,
  versionInForce,
  type DecisionModel,
  type ExpressionBackend,
} from '@ew/runtime/rules';
import type { KernelPort, ModuleContext, RuleHandle, RulesPort } from './context';

/**
 * Build the context a module runs with, from the workspace's resolved layer stack.
 * The platform's module host uses this; module tests use it through the real install path.
 */
export function createModuleContext(params: {
  tenantId: string;
  layers: readonly Layer[];
  kernel: KernelPort;
  expressions: ExpressionBackend;
}): ModuleContext {
  const { components } = resolveLayers(params.layers);
  const handles: RuleHandle[] = [];
  for (const c of components.values()) {
    if (c.type !== 'rule') continue;
    const parsed = rulePropsSchema.safeParse(c.props);
    if (!parsed.success) continue; // invalid rules never get this far: the change pipeline rejects them
    const props = parsed.data;
    if (props.enabled === false) continue;
    let model: DecisionModel | undefined;
    const getModel = (): DecisionModel => (model ??= parseDecisionModel(props.decision));
    handles.push({
      id: c.id,
      name: props.name,
      group: props.group,
      kind: props.kind,
      effectiveFrom: props.effectiveFrom,
      effectiveTo: props.effectiveTo,
      definedBy: c.definedBy,
      evaluate: (input) => evaluateDecision(getModel(), input, params.expressions).result,
      describe: () => describeDecision(getModel()),
    });
  }
  const rules: RulesPort = {
    inForce: (group, date) => rulesInForce(handles, group, date),
    versionInForce: (group, date) => versionInForce(handles, group, date),
    byId: (id) => handles.find((h) => h.id === id),
  };
  return { tenantId: params.tenantId, kernel: params.kernel, rules };
}
