/**
 * Typed inputs and outputs of every kernel operation. Integers that can exceed 2^53 (money in minor
 * units, quantities in thousandths) cross the boundary as decimal integer strings.
 */

/** Integer carried as a string, e.g. "120050". */
export type IntString = string;

export type RoundingMode = 'halfUp' | 'halfEven' | 'down' | 'up' | 'floor' | 'ceiling';

/** Rounding chosen by rules: mode, and the increment (in minor units) results must be a multiple of. */
export interface Rounding {
  mode?: RoundingMode;
  increment?: IntString;
}

export interface TaxCategory {
  code: string;
  /** Basis points, 0..=1_000_000. */
  rateBp: number;
  /** Charged on the line net plus the components listed before it on the same line. */
  compound?: boolean;
}

/** Round tax per line and component, or once per tax code for the whole document. */
export type TaxRoundingLevel = 'line' | 'document';

export interface DocumentLineInput {
  id: string;
  /** Thousandths: "1500" = 1.5. */
  quantity: IntString;
  unitPrice: IntString;
  /** One tax code. Give exactly one of `taxCode` or `taxCodes`. */
  taxCode?: string;
  /** Tax components in order (1 to 8). */
  taxCodes?: string[];
  discountBp?: number;
  /** Never negative. */
  discountAmount?: IntString;
}

export interface DocumentInput {
  currency: string;
  pricesIncludeTax: boolean;
  lines: DocumentLineInput[];
  taxCategories: TaxCategory[];
  documentDiscount?: IntString;
  /** Rounding for tax. */
  rounding?: Rounding;
  /** Rounding for line amounts and percentage discounts. Defaults to `rounding`. */
  amountRounding?: Rounding;
  taxRoundingLevel?: TaxRoundingLevel;
}

export interface DocumentLineTax {
  code: string;
  rateBp: number;
  /** Amount this component was charged on. */
  base: IntString;
  tax: IntString;
}

export interface DocumentLineResult {
  id: string;
  grossBeforeDiscount: IntString;
  discount: IntString;
  net: IntString;
  tax: IntString;
  total: IntString;
  taxes: DocumentLineTax[];
}

export interface DocumentResult {
  currency: string;
  lines: DocumentLineResult[];
  taxes: { code: string; rateBp: number; taxable: IntString; tax: IntString }[];
  subtotal: IntString;
  discountTotal: IntString;
  taxTotal: IntString;
  total: IntString;
}

export interface PriceEntry {
  priceList: string;
  item: string;
  minQuantity?: IntString;
  unitPrice: IntString;
  validFrom?: string;
  validTo?: string;
}

export type StockMovement =
  { kind: 'receipt'; id: string; quantity: IntString; unitCost: IntString } | { kind: 'issue'; id: string; quantity: IntString };

export interface StockLayer {
  quantity: IntString;
  value: IntString;
}

export interface Band {
  upTo?: IntString;
  rateBp: number;
}

export type Adjustment =
  | { kind: 'percent'; id: string; valueBp: number }
  | { kind: 'fixed'; id: string; amount: IntString }
  | { kind: 'set'; id: string; amount: IntString };

export interface KernelOps {
  'abi.version': { input: Record<string, never>; output: { abi: number } };
  'document.compute': { input: DocumentInput; output: DocumentResult };
  'tax.line': {
    input: { amount: IntString; rateBp: number; inclusive: boolean; rounding?: Rounding };
    output: { net: IntString; tax: IntString; gross: IntString };
  };
  'pricing.resolve': {
    input: { item: string; quantity: IntString; date: string; priceLists: string[]; entries: PriceEntry[] };
    output: { unitPrice: IntString; priceList: string; minQuantity: IntString };
  };
  'stock.cost': {
    input: { method: 'fifo' | 'average'; opening?: StockLayer[]; movements: StockMovement[]; allowNegative?: boolean; rounding?: Rounding };
    output: {
      movements: { id: string; quantity: IntString; value: IntString }[];
      layers: StockLayer[];
      quantityOnHand: IntString;
      inventoryValue: IntString;
    };
  };
  'money.allocate': { input: { total: IntString; weights: IntString[] }; output: IntString[] };
  'bands.progressive': {
    input: { amount: IntString; bands: Band[]; rounding?: Rounding };
    output: { total: IntString; bands: { from: IntString; to: IntString | null; base: IntString; amount: IntString }[] };
  };
  'percentage.capped': {
    input: {
      amount: IntString;
      rateBp: number;
      baseFloor?: IntString;
      baseCeiling?: IntString;
      minimum?: IntString;
      maximum?: IntString;
      rounding?: Rounding;
    };
    output: { base: IntString; amount: IntString };
  };
  'adjustments.apply': {
    input: { base: IntString; adjustments: Adjustment[]; rounding?: Rounding; floorAtZero?: boolean };
    output: { steps: { id: string; delta: IntString; after: IntString }[]; result: IntString };
  };
  prorate: { input: { amount: IntString; part: IntString; whole: IntString; rounding?: Rounding }; output: { amount: IntString } };
  'period.days': { input: { from: string; to: string }; output: { days: number } };
}

export type KernelOp = keyof KernelOps;
export const KERNEL_OPS: readonly KernelOp[] = [
  'abi.version',
  'document.compute',
  'tax.line',
  'pricing.resolve',
  'stock.cost',
  'money.allocate',
  'bands.progressive',
  'percentage.capped',
  'adjustments.apply',
  'prorate',
  'period.days',
];

/** Kernel ABI version this binding was written for. */
export const KERNEL_ABI = 2;
