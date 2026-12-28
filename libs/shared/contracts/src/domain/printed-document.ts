export interface Labelled {
  readonly label: string;
  readonly value: string;
}

/** A document ready to be drawn: nothing in it but finished text. */
export interface PrintedDocument {
  readonly heading: string;
  /** The record's own name, such as its number. */
  readonly number: string;
  readonly business: { readonly name: string; readonly lines: readonly string[] };
  readonly accent?: string | undefined;
  readonly party?: { readonly label: string; readonly name: string; readonly lines: readonly string[] } | undefined;
  readonly details: readonly Labelled[];
  readonly table?:
    | { readonly columns: readonly { readonly label: string; readonly amount: boolean }[]; readonly rows: readonly (readonly string[])[] }
    | undefined;
  readonly totals: readonly Labelled[];
  readonly notes: readonly { readonly label?: string | undefined; readonly text: string }[];
  readonly signatures: readonly string[];
  readonly footer?: string | undefined;
}
