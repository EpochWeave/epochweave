/**
 * Starter tax codes setup creates after the chart: edit their rates to your country's. Rows: step id,
 * code, name, rate, use, and the setup step that found the account they post to.
 */
export const TAX_CODES = [
  ['salesTax', 'S16', 'Sales tax 16%', '0.16', 'sales', 'taxPayable'],
  ['salesExempt', 'S0', 'Sales, no tax', '0', 'sales', 'taxPayable'],
  ['purchaseTax', 'P16', 'Purchase tax 16%', '0.16', 'purchases', 'taxReceivable'],
] as const;
