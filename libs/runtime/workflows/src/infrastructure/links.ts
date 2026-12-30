import type { CommandContext } from '@ew/platform/commands';
import type { ResolvedComponent } from '@ew/platform/layering';
import { isDomainError } from '@ew/shared/utils';
import { asVariable, fieldsOf, type Links } from '../domain/variables';
import type { WorkflowEngineDeps } from './engine-deps';

/** How formulas read linked records with somebody's rights (ADR 0059). One that is gone, or that they may not see, reads as empty. */
export function linksAs(
  deps: Pick<WorkflowEngineDeps, 'execute'>,
  ctx: CommandContext,
  components: ReadonlyMap<string, ResolvedComponent>,
): Links {
  return {
    fieldsOf: (object) => fieldsOf(components, object),
    read: async (object, id) => {
      try {
        return asVariable(await deps.execute(ctx, 'records.get', { object, id }));
      } catch (e) {
        if (isDomainError(e) && (e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN')) return null;
        throw e;
      }
    },
  };
}
