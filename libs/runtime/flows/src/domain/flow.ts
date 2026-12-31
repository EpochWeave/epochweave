import type { FlowProps } from '@ew/shared/contracts';

export interface Transition {
  readonly event: string;
  readonly from: string;
  readonly target: string;
  readonly label?: string;
  readonly guard?: string;
  readonly roles?: readonly string[];
}

/** A status flow ready to run. Built from metadata that the change pipeline already checked. */
export interface Flow {
  readonly id: string;
  readonly object: string;
  readonly field: string;
  readonly name: string;
  readonly initial: string;
  readonly states: ReadonlyMap<
    string,
    { readonly label?: string; readonly final: boolean; readonly lock: boolean; readonly transitions: readonly Transition[] }
  >;
}

export function compileFlow(id: string, props: FlowProps): Flow {
  const states = new Map<string, { label?: string; final: boolean; lock: boolean; transitions: Transition[] }>();
  for (const [name, st] of Object.entries(props.states)) {
    const transitions = Object.entries(st.on ?? {}).map(([event, t]) => ({
      event,
      from: name,
      target: t.target,
      ...(t.label !== undefined ? { label: t.label } : {}),
      ...(t.guard !== undefined ? { guard: t.guard } : {}),
      ...(t.roles !== undefined ? { roles: t.roles } : {}),
    }));
    states.set(name, {
      ...(st.label !== undefined ? { label: st.label } : {}),
      final: st.type === 'final',
      lock: st.lock === true,
      transitions,
    });
  }
  return { id, object: props.object, field: props.field, name: props.name, initial: props.initial, states };
}

/**
 * Transitions out of `state`; none for unknown or final states. A record without one was there before the flow
 * was, so it is where new records start.
 */
export function transitionsFrom(flow: Flow, state: string | null | undefined): readonly Transition[] {
  return flow.states.get(state ?? flow.initial)?.transitions ?? [];
}
