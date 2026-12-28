import type { DocumentProps, WorkspaceSettingsDoc } from '@ew/shared/contracts';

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

/** What the document reads from the record and the records it links to, already as text. */
export interface PrintedValues {
  readonly number: string;
  readonly text: (path: string) => string;
  readonly label: (path: string) => string;
  readonly party?: { readonly label: string; readonly name: string; readonly lines: readonly string[] } | undefined;
  readonly table?: PrintedDocument['table'];
}

/** Put a layout and its values together. Details without a value are left out. */
export function printed(layout: DocumentProps, values: PrintedValues, settings: WorkspaceSettingsDoc): PrintedDocument {
  const labelled = (list: readonly { readonly field: string; readonly label?: string | undefined }[] | undefined): Labelled[] =>
    (list ?? []).map((f) => ({ label: f.label ?? values.label(f.field), value: values.text(f.field) }));
  return {
    heading: layout.heading ?? layout.name,
    number: values.number,
    business: businessBlock(settings),
    accent: settings.branding.accent,
    party: values.party,
    details: labelled(layout.fields).filter((d) => d.value !== ''),
    table: values.table,
    totals: labelled(layout.totals),
    notes: (layout.notes ?? [])
      .map((n) => ({ label: n.label, text: n.text ?? values.text(n.field ?? '') }))
      .filter((n) => n.text.trim() !== ''),
    signatures: layout.signatures ?? [],
    footer: layout.footer,
  };
}

/** The business as its papers name it: trading name on top, and what a customer needs to reach or pay it. */
function businessBlock({ name, business: b }: WorkspaceSettingsDoc): PrintedDocument['business'] {
  const shown = b.tradingName ?? b.legalName ?? name;
  const a = b.address;
  const country = a?.country !== undefined ? new Intl.DisplayNames('en', { type: 'region' }).of(a.country) : undefined;
  const together = (...parts: (string | undefined)[]): string => parts.filter((p) => p !== undefined && p !== '').join(', ');
  return {
    name: shown,
    lines: [
      b.legalName !== undefined && b.legalName !== shown ? b.legalName : '',
      together(a?.line1, a?.line2),
      together(a?.city, a?.region, a?.postalCode, country),
      together(b.phone, b.email),
      b.website ?? '',
      b.taxNumber !== undefined && b.taxNumber !== '' ? `Tax number ${b.taxNumber}` : '',
      b.registrationNumber !== undefined && b.registrationNumber !== '' ? `Registration ${b.registrationNumber}` : '',
    ].filter((l) => l !== ''),
  };
}
