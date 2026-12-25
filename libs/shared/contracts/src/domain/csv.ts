/**
 * One CSV cell, quoted when needed. Text that a spreadsheet would run as a formula (leading =, +,
 * -, @, tab or carriage return) gets a leading apostrophe; plain numbers such as -12.50 are kept.
 */
export function csvCell(value: unknown): string {
  const text = typeof value === 'string' ? value : value === null || value === undefined ? '' : JSON.stringify(value);
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) || safe !== text ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function csvLine(values: readonly unknown[]): string {
  return values.map(csvCell).join(',');
}
