import { defineModule } from '@ew/sdk';
import { bank } from './bank/statements';
import { close } from './close/year-end';
import { revaluation } from './close/revaluation';
import { accountLayout, accounts, accountViews } from './ledger/accounts';
import { entries, entryLayout, entryViews, reversal } from './ledger/entries';
import { journals } from './ledger/journals';
import { periods } from './ledger/periods';
import { setup } from './ledger/setup';
import { aging } from './reports/aging';
import { overview } from './reports/overview';
import { statements } from './reports/statements';
import { contacts } from './sales-purchases/contacts';
import { BILL, document, INVOICE } from './sales-purchases/documents';
import { payments } from './sales-purchases/payments';
import { taxCodes } from './sales-purchases/tax-codes';
import { settings } from './settings';

/**
 * Accounting: double-entry bookkeeping as data (spec: docs/specs/accounting.md).
 *
 * - Chart of accounts: five types, report groups, roles the module relies on; the normal side is
 *   calculated from the type.
 * - Journals number their entries: `{journalCode}-{YYYY}-{####}`, given when an entry is posted.
 * - Journal entries: draft → posted → reversed. Posted and reversed entries are locked with their
 *   lines; posting needs two lines, equal debits and credits above zero, and a date in no closed
 *   period. Mistakes are corrected by reversing (a mirror entry), never by editing.
 * - Lines are typed in any currency; the company-currency debit and credit are calculated at the
 *   rate typed on the line, else the day's rate for the entry date (Settings > Currencies). The
 *   company currency is the workspace's base currency.
 * - Fiscal periods: open → closed; a closed period refuses postings.
 * - Setup creates a starter chart and journals once, as the workspace's own records.
 *
 * Nothing here is code: every rule is a model, flow or workflow a workspace can change.
 *
 * Layout: one folder per area of accounting (ledger, sales-purchases, bank, close, reports), one
 * file per object with everything about it, starter data in data/, builders in shared/.
 */
export default defineModule({
  manifest: {
    key: 'accounting',
    name: 'Accounting',
    version: '0.8.0',
    tier: 'official',
    description:
      'Double-entry bookkeeping: chart of accounts, journals, posted entries that never change, fiscal periods, statements, invoices, bills, payments, aging, bank reconciliation, revaluation of foreign balances and year-end close.',
    summary: 'Books, invoices, bills and bank',
    categories: ['finance'],
    icon: 'ledger',
    accent: '#0f766e',
    publisher: 'EpochWeave',
  },
  // In the order the module has always declared them: the ledger, its workflows and pages, the
  // statements, then sales and purchases, bank, close and the overview.
  layer: [
    settings,
    ...accounts,
    ...journals,
    ...periods,
    ...entries,
    ...reversal,
    ...setup,
    ...entryLayout,
    ...accountLayout,
    ...entryViews,
    ...accountViews,
    ...statements,
    ...contacts,
    ...taxCodes,
    ...document(INVOICE),
    ...document(BILL),
    ...payments,
    aging('invoice', 'customer', 'issued', 'Receivables aging', 'clipboard'),
    aging('bill', 'supplier', 'approved', 'Payables aging', 'clipboard'),
    ...bank,
    ...close,
    ...revaluation,
    overview,
  ],
});
