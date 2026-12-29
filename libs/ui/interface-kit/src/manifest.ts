import type { InterfaceManifest, InterfaceNeed, InterfaceNeedType } from '@ew/shared/contracts';

type Fixed<T> = T extends object ? { readonly [K in keyof T]: Fixed<T[K]> } : T;
type Manifest = Fixed<InterfaceManifest>;

/** Declares what an interface needs, offers and sends. Its types follow, so the page cannot use a field it did not ask for. */
export const defineManifest = <const M extends Manifest>(manifest: M): M => manifest;

type Cell<T extends InterfaceNeedType> = T extends 'number' | 'money'
  ? number | undefined
  : T extends 'state'
    ? boolean
    : string | undefined;
type Needs = Readonly<Record<string, Fixed<InterfaceNeed>>>;

/** One record, holding only what the interface asked for. */
export type RowOf<M extends Manifest> = { readonly id: string } & {
  readonly [K in keyof M['needs']]: M['needs'] extends Needs ? Cell<M['needs'][K]['type']> : never;
};
export type OptionsOf<M extends Manifest> = {
  readonly [K in keyof M['options']]: M['options'][K] extends { kind: 'switch' } ? boolean : string;
};
export type SendOf<M extends Manifest> = M['sends'] extends { fields: infer F } ? { readonly [K in keyof F]?: string } : never;

export interface ViewProps<M extends Manifest> {
  readonly rows: readonly RowOf<M>[];
  readonly options: OptionsOf<M>;
  /** Whether an optional need is matched to a field here. */
  readonly fitted: (need: keyof M['needs']) => boolean;
  /** The values of a matched choice, in order. */
  readonly choices: (need: keyof M['needs']) => readonly string[];
  readonly client: string;
  readonly money: (amount: number | undefined) => string;
  /** Today where the workspace is, as YYYY-MM-DD. */
  readonly today: string;
  /** Save what a person typed. Rejects with a message to show when it was not saved. */
  readonly send: (values: SendOf<M>) => Promise<void>;
}
