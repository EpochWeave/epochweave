import type { InterfaceManifestInput, InterfaceNeedType, InterfaceRow, InterfaceState, OrderTotals } from '@ew/shared/contracts';

type Fixed<T> = T extends object ? { readonly [K in keyof T]: Fixed<T[K]> } : T;
type Manifest = Fixed<InterfaceManifestInput>;

/** Declares what an interface needs, offers and sends. Its types follow, so the page cannot use a field it did not ask for. */
export const defineManifest = <const M extends Manifest>(manifest: M): M => manifest;

type Cell<T extends InterfaceNeedType> = T extends 'number' | 'money'
  ? number | undefined
  : T extends 'state'
    ? boolean
    : T extends 'photos'
      ? readonly string[] | undefined
      : string | undefined;
type Cells<N> = { readonly [K in keyof N]: N[K] extends { readonly type: infer T extends InterfaceNeedType } ? Cell<T> : never };

/** One record: what the interface asked for, by need, and what the workspace added. */
export type RowOf<M extends Manifest> = Omit<InterfaceRow, 'cells'> & {
  readonly cells: Cells<M['needs']>;
};
export type OptionsOf<M extends Manifest> = {
  readonly [K in keyof M['options']]: M['options'][K] extends { kind: 'switch' } ? boolean : string;
};
type Sent<F> = { readonly [K in keyof F as F[K] extends { type: 'total' | 'items' } ? never : K]?: string };
export type SendOf<M extends Manifest> = M['sends'] extends { fields: infer F } ? Sent<F> : never;

export interface LineOf<M extends Manifest> {
  readonly row: RowOf<M>;
  readonly quantity: number;
}

export interface ViewProps<M extends Manifest> extends Pick<InterfaceState, 'client' | 'today' | 'names' | 'extra' | 'noun' | 'taken'> {
  readonly rows: readonly RowOf<M>[];
  readonly options: OptionsOf<M>;
  /** The words of a `list` option. */
  readonly words: (option: keyof M['options']) => readonly string[];
  /** Whether an optional need is matched to a field here. */
  readonly fitted: (need: keyof M['needs']) => boolean;
  /** The values of a matched choice, in order. */
  readonly choices: (need: keyof M['needs']) => readonly string[];
  readonly money: (amount: number | undefined) => string;
  /** Why this many of an item cannot be in the order, when a rule of the workspace stops it. */
  readonly stops: (row: RowOf<M>, quantity: number) => string | undefined;
  /** The order added up by the workspace's rules, as the platform will when it saves it. */
  readonly addUp: (lines: readonly LineOf<M>[], answers: SendOf<M>) => OrderTotals;
  /** Save what a person sent. Rejects with a message to show when it was not saved. */
  readonly send: (values: SendOf<M>, lines?: readonly LineOf<M>[]) => Promise<void>;
}
