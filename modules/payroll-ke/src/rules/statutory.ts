import { parallelDecision, type LayerEntry } from '@ew/sdk';

/**
 * Kenyan statutory payroll parameters as a decision model (group payroll.statutory).
 * All amounts are KES minor units (cents); rates are basis points. A change in law is a new version
 * with a later effectiveFrom, published through the change pipeline. Earlier payslips keep the
 * version that was in force for their period.
 */
export interface KenyaStatutoryValues {
  /** Monthly PAYE bands: [upper limit or undefined for the top band, rate bp]. */
  bands: [number | undefined, number][];
  nssf: { rateBp: number; lowerLimit: number; upperLimit: number };
  shif: { rateBp: number; minimum: number };
  housingLevy: { rateBp: number };
  personalRelief: number;
}

/** Finance Act 2023 bands; NSSF year 3 limits (from Feb 2025); SHIF from Oct 2024. */
export const KENYA_2025_02: KenyaStatutoryValues = {
  bands: [
    [2_400_000, 1000],
    [3_233_300, 2500],
    [50_000_000, 3000],
    [80_000_000, 3250],
    [undefined, 3500],
  ],
  nssf: { rateBp: 600, lowerLimit: 800_000, upperLimit: 7_200_000 },
  shif: { rateBp: 275, minimum: 30_000 },
  housingLevy: { rateBp: 150 },
  personalRelief: 240_000,
};

const str = (s: string): string => JSON.stringify(s);

export function kenyaStatutoryDecision(v: KenyaStatutoryValues): Record<string, unknown> {
  const contributionColumns = ['code', 'name', 'rateBp', 'baseFloor', 'baseCeiling', 'minimum', 'deductible', 'employerRateBp'].map(
    (f) => ({ id: f, name: f, field: f }),
  );
  const row = (cells: Record<string, string | number | boolean | undefined>): Record<string, string> =>
    Object.fromEntries(
      Object.entries(cells)
        .filter(([, x]) => x !== undefined)
        .map(([k, x]) => [k, typeof x === 'string' ? str(x) : String(x)]),
    );
  return parallelDecision([
    {
      kind: 'table',
      name: 'PAYE bands (monthly)',
      hitPolicy: 'collect',
      outputPath: 'bands',
      inputs: [],
      outputs: [
        { id: 'upTo', name: 'Up to', field: 'upTo' },
        { id: 'rateBp', name: 'Rate (bp)', field: 'rateBp' },
      ],
      rows: v.bands.map(([upTo, rate]) => row({ upTo, rateBp: rate })),
    },
    {
      kind: 'table',
      name: 'Contributions',
      hitPolicy: 'collect',
      outputPath: 'contributions',
      inputs: [],
      outputs: contributionColumns,
      rows: [
        row({
          code: 'NSSF_I',
          name: 'NSSF Tier I',
          rateBp: v.nssf.rateBp,
          baseCeiling: v.nssf.lowerLimit,
          deductible: true,
          employerRateBp: v.nssf.rateBp,
        }),
        row({
          code: 'NSSF_II',
          name: 'NSSF Tier II',
          rateBp: v.nssf.rateBp,
          baseFloor: v.nssf.lowerLimit,
          baseCeiling: v.nssf.upperLimit,
          deductible: true,
          employerRateBp: v.nssf.rateBp,
        }),
        row({ code: 'SHIF', name: 'Social Health Insurance Fund', rateBp: v.shif.rateBp, minimum: v.shif.minimum, deductible: true }),
        row({
          code: 'AHL',
          name: 'Affordable Housing Levy',
          rateBp: v.housingLevy.rateBp,
          deductible: true,
          employerRateBp: v.housingLevy.rateBp,
        }),
      ],
    },
    {
      kind: 'table',
      name: 'Reliefs',
      hitPolicy: 'collect',
      outputPath: 'reliefs',
      inputs: [],
      outputs: [
        { id: 'code', name: 'Code', field: 'code' },
        { id: 'name', name: 'Name', field: 'name' },
        { id: 'amount', name: 'Amount', field: 'amount' },
      ],
      rows: [row({ code: 'PERSONAL_RELIEF', name: 'Personal relief', amount: v.personalRelief })],
    },
    { kind: 'expressions', name: 'Rounding', outputPath: 'rounding', expressions: [{ key: 'mode', value: str('halfUp') }] },
  ]);
}

/** A statutory version as a layer entry: the module ships one; tenants and later versions add more. */
export function kenyaStatutoryRule(
  id: string,
  effectiveFrom: string,
  values: KenyaStatutoryValues,
  name = `Kenya statutory payroll from ${effectiveFrom}`,
): LayerEntry {
  return {
    op: 'define',
    id,
    type: 'rule',
    props: {
      object: 'payroll.payslip',
      name,
      kind: 'parameters',
      on: 'compute',
      group: 'payroll.statutory',
      effectiveFrom,
      decision: kenyaStatutoryDecision(values),
    },
    ownership: { decision: 'customizable', enabled: 'tenantOwned' },
  };
}
