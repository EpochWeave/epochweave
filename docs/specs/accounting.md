# Accounting module

Owner request (2026-12-24): build one product module in depth, the way any module is created,
installed and connected, and choose accounting. Research how established systems do it first.

Status: phase A (ledger and statements) done; phases B to D to come. Money-sensitive: every part is
listed under "Needs human approval".

## 1. What established systems agree on

Sources: the public documentation of Odoo, ERPNext, Xero, QuickBooks, Sage Intacct, Oracle,
Dynamics, Beancount, and Fowler's accounting patterns (links at the end).

1. **Double entry.** Every transaction is a set of postings whose debits equal their credits. An
   entry that does not balance cannot be posted.
2. **Five account types.** Asset, liability, equity, income, expense. The type decides the
   statement (balance sheet or profit and loss) and the normal side (debit for assets and expenses,
   credit for the rest). Accounts carry a code; ranges by type (1xxx assets, 2xxx liabilities, ...)
   are a convention, not a rule. Group accounts organise; only ledger accounts take postings.
   Some accounts have a role the system relies on (receivable, payable, retained earnings, tax).
3. **The ledger is immutable once posted.** A posted entry is never edited or deleted. A mistake
   is corrected by a reversing entry (the original with debits and credits swapped), then a new
   entry. Both stay visible and are linked. (ERPNext's "immutable ledger"; Fowler's reversal
   adjustment.)
4. **Drafts are free.** Until posting, an entry can change or be deleted. Posting gives it its
   number from a gap-free sequence per journal and year.
5. **Journals** group entries by kind (general, sales, purchases, bank, cash) and give the
   numbering.
6. **Closed periods.** A lock date or closed accounting period refuses posting (and reversal) into
   it. Closing a year moves income and expense balances to retained earnings with a closing entry;
   the history stays.
7. **Reports are derived, never stored**: trial balance, profit and loss, balance sheet, general
   ledger by account, each for a date or a period, with drill-down to the postings.
8. **Multi-currency.** Each posting keeps its amount in the transaction currency and its value in
   the company currency at a rate. Balances and reports are in the company currency. Revaluing
   open foreign balances books unrealised gains or losses, reversed the next day (section D2).
9. **Receivables and payables** come from invoices and bills that post their own entries (posting
   rules): receivable or payable against income or expense, with tax to its own account. Payments
   are allocated to invoices; what is left open is aged (current, 1-30, 31-60, 61-90, over 90 days
   past due).
10. **Bank reconciliation** matches bank statement lines to ledger postings on the bank account,
    by rules (amount, date, reference) with suggestions; a statement is reconciled when every line
    is matched and its closing balance equals the ledger.
11. **Dimensions** (cost centre, project, branch) tag postings for reporting without multiplying
    accounts (later phase).

## 2. How it is built here

Accounting is a module like any other: `modules/accounting/src/module.ts` with `defineModule`,
importing only `@ew/sdk`, `@ew/contracts/*` and `@ew/shared/*`. A workspace installs it through the
change pipeline (`installModule`), from the Modules page or a change set. Every business rule is
data the module ships and a tenant can patch: objects, fields, flows, calculation and validation
models, workflows, layouts, navigation and reports. Nothing about accounting goes into the engine,
the platform or the web app.

When the module needs something the platform cannot yet do, the platform gains a generic block
(usable by any module), with its own spec section, tests and ADR:

| Block          | What it does (generic)                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Module tooling | `pnpm nx g @ew/tools:module`; `modules.available`; Settings → Modules to install, upgrade and remove                                       |
| Locked states  | A flow state with `lock: true` refuses edits and deletes of the record and of its lines; fields marked `editableWhenLocked` stay editable  |
| Sequences      | A text field with `sequence` gets a gap-free number (pattern, per-scope counter, yearly reset) on create or on entering a state            |
| Lookups        | A calculation model reads a field of a record linked by a relation field, at save time (`lookups`)                                         |
| Aggregation    | `records.aggregate`: group by fields (and one-level relation paths), count and sum, with list filters and the read scope, in one statement |
| Reports        | A `report` component: sections, detail rows, formula rows and period columns; a report page with drill-down                                |
| CSV import     | Import rows into any object with a column mapping, checked like any create                                                                 |

## 3. The module (phase A: the ledger)

Namespace `accounting`. Base currency: a model parameter `baseCurrency` (default `KES`) that the
tenant sets once; every ledger amount must be in it.

**Account** (`accounting.account`): code (unique), name, type (asset, liability, equity, income,
expense), group (current asset, bank and cash, receivable, fixed asset, current liability,
payable, non-current liability, equity, retained earnings, revenue, other income, cost of sales,
operating expense, other expense), parent account, role (none, receivable, payable, retained
earnings, tax collected, tax paid, rounding), postable (yes), archived, description. Normal side is
calculated from the type. Validation: a group account cannot be postable and have a parent of the
wrong type.

**Journal** (`accounting.journal`): code (unique), name, kind (general, sales, purchases, bank,
cash), default account.

**Fiscal period** (`accounting.period`): name, start, end; flow open → closed (reopen allowed with a
role). Validation: start ≤ end; periods do not overlap.

**Journal entry** (`accounting.entry`): number (sequence `{journal}-{YYYY}-{####}` on posting),
date, journal, reference, memo, reversal of (entry), totals (debit, credit, difference, line count;
calculated from lines). Flow: draft → posted → reversed (final); posted is locked, reversed is
locked. Posting guard (validation on transition): at least two lines; debits equal credits and are
above zero; the date is in no closed period.

**Journal line** (`accounting.line`): entry (parent), account, description, debit, credit (company
currency), amount in currency and rate (optional), partner (text, later a relation). Validation on
save: exactly one of debit and credit above zero, neither negative; amounts in the base currency;
the account is postable and not archived. When amount in currency and rate are given, debit or
credit is calculated from them.

**Reversal** (workflow, manual on a posted entry, for people with the accountant role): asks for
the date, creates an entry with the lines swapped and `reversalOf` set, posts it, then moves the
original to reversed. If the date is in a closed period, nothing changes.

**Chart of accounts**: a starter chart (about 40 accounts, codes by type, no country rules) and
journals, created by a setup workflow the first time (so they are the tenant's records, freely
editable), not hard-coded.

**Roles**: accountant (post, reverse, close periods), bookkeeper (draft entries), viewer.

**Statements** (report components, ADR 0022), from posted and reversed lines (an entry and its
reversal net to zero): a trial balance as of a date (each account on its debit or credit side,
totals equal), a profit and loss for a period against the period before (revenue, cost of sales,
gross profit, operating expenses, operating profit, other income and expenses, net profit), and a
balance sheet as of a date against a year earlier (assets by group; liabilities and equity, with
earnings not yet closed, so that the two sides are equal). Each account line opens the account.

## 4. Phase B: receivables and payables

**Contacts** (`accounting.contact`): name, customer and/or supplier, email, phone, payment terms in
days (default 30).

**Tax codes** (`accounting.taxCode`): code, name, rate, whether it is for sales or purchases, the
account it posts to (tax payable for sales, tax receivable for purchases), active. Tax is
calculated per line from the line's code at save time and kept on the line, so a later change of
rate does not change an issued invoice.

**Customer invoices** (`accounting.invoice`, lines `accounting.invoiceLine`): customer, date, due
date (calculated from the customer's terms unless given), reference; lines with description,
income account, quantity, unit price, tax code; calculated net, tax and gross per line; totals,
amount paid and balance. Flow: draft → issued (locked) → paid, and issued → voided. Issuing is a
workflow, the posting rule as data: it posts an entry in the sales journal (debit the receivable
account with the total; credit each line's income account with its net and each tax code's account
with its tax), then moves the invoice to issued; the issue transition is guarded by that posted
entry, so an invoice is never issued without its entry. Numbers `INV-{YYYY}-{####}` on issue.
Voiding reverses the entry and needs no payments against it.

**Supplier bills** (`accounting.bill`, lines `accounting.billLine`): the mirror image: debit each
line's expense account and the purchase tax account, credit the payable account. Numbers
`BILL-{YYYY}-{####}`.

**Payments** (`accounting.payment`, allocations `accounting.allocation`): received from a customer
or sent to a supplier, date, amount, the bank or cash account, reference; allocations say how much
goes to which invoice or bill. Posting a payment posts its entry (received: debit bank, credit
receivable; sent: debit payable, credit bank), recalculates the documents it pays, and marks those
with nothing left to pay as paid. Allocations cannot exceed the payment or a document's balance.

**Aging**: open invoices (and bills) by customer (supplier) in buckets by days past due: not yet
due, 1–30, 31–60, 61–90, over 90, on balances as they are now.

**Generic blocks this needs** (ADR 0023):

- a relation marked `parent` can say `lockWithParent: false`: the record counts in its parent's
  totals but is not frozen by it (an allocation of a payment to an issued invoice);
- model aggregates whose filters go one relation away (`payment.status`), loaded like reports;
- `records.recalculate`: recompute a record's calculated fields, also when it is locked (only
  derived values change, and nothing else);
- report filters relative to the report's date (`{ "days": -30 }`).

## 5. Later phases

- **C. Bank** (done): a statement (bank account, period, opening and closing balance) with lines
  imported from CSV through `records.import` (every row converted and checked, then all saved or
  none). Match by amount links each open line to the single unmatched posted ledger line on the
  bank account with the same signed amount dated inside the statement; an ambiguous or missing
  match is left for a person. An unmatched line can name an account and be posted, which writes a
  balanced entry (bank against that account) and links it. Reconcile requires no open lines and
  opening plus lines equal to closing; a reconciled statement locks, while each line's match stays
  editable (`editableWhenLocked`). Acceptance: import refuses a file with one bad row and saves
  nothing; matching links only exact single candidates; posting an unmatched line balances; the
  reconcile guard names what is missing; a ledger line can be matched to one statement line only.
- **D. Close** (done): year-end close and opening balances.
- **D2. Revaluation** (done in 0.7.0): open foreign balances valued again on a date. Dimensions are
  still to come.

### D2. Revaluation of open foreign balances

What established systems do: ERPNext's exchange rate revaluation and Sage Intacct's foreign
currency revaluation value open receivables, payables and foreign bank balances at the closing rate
and book the difference as an unrealised gain or loss, reversed on the first day of the next period
so the realised difference is booked in full when the money moves.

Ours, as data:

- A **revaluation** names a date. Revalue (a workflow) finds what is open on that date in another
  currency: issued invoices and approved bills dated on or before it (and those settled only after
  it, by their new `paidOn`), less what was paid by that date; and every ledger account **held in**
  another currency (a new `currency` on accounts, for bank and cash accounts in dollars, say).
  Lines on such an account must be in its currency, except revaluation entries, which adjust only
  its company-currency value.
- Each balance becomes a **revaluation line** whose model reads the rate on the date (the same
  rates input as journal lines) and works out what it is worth and the adjustment: worth less
  carried for invoices and accounts; carried less worth for bills (owed). Carried means at the
  document's own rate, or the rates the account's lines were posted at.
- One entry on the date debits or credits each adjusted account, with the difference to the
  account with the new **unrealised exchange gains and losses** role (4930 in the starter chart).
  Its mirror is posted on the next day and the original marked reversed. The revaluation then locks.
- Nothing acts on a partial list: more than 100 open foreign invoices or bills (or groups) on the
  day stops the run with a message. Without the role or a general journal, or with nothing moved,
  it says so and posts nothing.
- Acceptance: a $200 invoice carried at 129.5 and worth 131 gains 300; a €50 bill carried at 140
  and worth 145 loses 250 (credit payables); a $100 dollar account gains 150; the entry and its
  next-day mirror net to zero; a payment after the date does not reduce what was open on it; a date
  with nothing moved posts nothing.

### D. Year-end close and opening balances

What established systems do: ERPNext's period closing voucher posts one entry on the last day of the
year that brings every income and expense account to zero against a retained earnings account, and
its profit and loss leaves that entry out; Sage Intacct and Dynamics close the year the same way and
then lock it; Odoo computes "current year earnings" without an entry, which hides the step people
audit. We follow the voucher approach, because the entry is visible, numbered and reversible.

- **Year-end close** (object): name, first and last day of the year, the closing entry, status
  open → closed. Years cannot overlap.
- **Close the year** (workflow, accountants): refuses unless the year is open and no draft entry is
  dated in it; finds the account with the retained earnings role and the general journal; reads the
  year's posted lines on income and expense accounts grouped by account (a generic `recordGroups`
  step, through `records.groups`, so the reader's access applies); writes one closing entry dated
  the last day: each account's balance on the opposite side, and the net to retained earnings
  (credit for a profit, debit for a loss); posts it; links it; closes the year. An account with a
  zero balance gets no line; a year with no income or expense to close is refused ("Nothing to
  close"), since closing it would change nothing.
- A closed year refuses postings dated in it, like a closed period. The one exception is the
  reversal of that year's own closing entry.
- **Reopen the year** (workflow, owners and admins): posts the mirror of the closing entry on the
  same date, marks the closing entry reversed, then reopens the year. Reverse entry refuses closing
  entries: a closing entry is undone only by reopening its year.
- Closing entries and their mirrors carry the year they close (`entry.yearEnd`). The profit and loss
  leaves them out, so a closed year still shows its profit; the balance sheet and trial balance
  include them, so after closing the earnings move into retained earnings and the totals agree.
- **Opening balances**: setup adds an Opening balance equity account (role `openingBalance`). A
  business moving from another system creates one entry dated the day before its first day, imports
  the old trial balance into its lines from CSV, and puts any difference on Opening balance equity.
- `recordGroups` step: object, group by up to three fields (a field or `relation.field`, each named
  with `as`), sums of number or money fields, filters; gives later steps a list of records with the
  group values, the sums and `count`. It refuses to run if there are more groups than its limit
  (at most 100), so a closing entry is never written from a partial list.

Acceptance (phase D):

1. Closing a year with income and expenses posts one balanced entry dated its last day that brings
   every income and expense account to zero and moves the net profit to retained earnings; the year
   is closed and links the entry.
2. The profit and loss for the year still shows the same net profit after closing; the balance sheet
   still balances, with nothing left under earnings not yet closed for that year.
3. A posting dated in the closed year is refused; one dated after it is accepted.
4. Closing again, closing with a draft entry in the year, or closing without a retained earnings
   account is refused with a readable message and posts nothing.
5. A loss is closed with a debit to retained earnings.
6. Reverse entry refuses a closing entry; Reopen the year posts its mirror, marks it reversed and
   reopens the year; closing again afterwards gives the same figures.
7. Opening balances imported into an entry's lines post as one balanced entry.
8. Only accountants close a year; only owners and admins reopen one.

## 6. Integrity requirements (all phases)

- Posting and line writes are serialised: a line write locks its parent row for share and checks
  the parent is not locked; a transition locks the record for update before its guard reads the
  lines. A line added while an entry is being posted either lands before (and is counted) or is
  refused.
- Amounts are exact decimals with currency; sums never use floats.
- Every change is audited; posted entries can only be reversed, never deleted (restore of a draft
  is fine).
- Reports read only posted lines.

## 7. Acceptance tests (phase A)

1. A new workspace installs the module from the registry; the objects, flows, layouts and sidebar
   appear; setup creates the starter chart and journals once.
2. A balanced draft entry posts and gets the next number; a second posted entry in the same journal
   and year gets the following number with no gap, even when a draft between them was deleted.
3. An unbalanced entry, an entry with one line, an entry with a zero total, and an entry dated in a
   closed period are refused with readable messages.
4. A line with both debit and credit, a negative amount, another currency, or a group or archived
   account is refused.
5. A posted entry and its lines cannot be edited or deleted; adding a line to it is refused.
6. Reversing a posted entry creates a posted mirror entry linked to it and marks the original
   reversed; the trial balance is unchanged by the pair.
7. A line saved concurrently with posting is either counted or refused (no unbalanced posted
   entry).
8. A viewer cannot post; a bookkeeper can draft but not post; an accountant can post and reverse.
9. Another tenant sees nothing.

## 8. Acceptance tests (phase B)

1. Setup adds tax codes; a contact gets a due date from its terms.
2. An invoice's lines calculate net, tax and gross; the invoice totals them.
3. Issuing posts one balanced sales entry (receivable, income per line, tax per code) and numbers
   the invoice; an invoice cannot be issued by hand without its entry; issued invoices are locked.
4. A bill posts the mirror entry.
5. A payment received and allocated to two invoices posts its entry, reduces their balances, and
   marks the fully paid one paid; over-allocation is refused.
6. Voiding an issued invoice without payments reverses its entry; with payments it is refused.
7. The aging report puts each open invoice in its bucket by days past due.
8. The trial balance still balances; receivables equal the open invoice balances.

## Sources

- Odoo bank reconciliation and reconciliation models:
  https://www.odoo.com/documentation/master/applications/finance/accounting/bank/reconciliation.html
- ERPNext immutable ledger, period closing voucher, exchange rate revaluation:
  https://docs.frappe.io/erpnext/immutable-ledger-in-erpnext,
  https://docs.frappe.io/erpnext/user/manual/en/accounts/period-closing-voucher,
  https://docs.frappe.io/erpnext/exchange-rate-revaluation.md
- Xero chart of accounts: https://www.xero.com/glossary/chart-of-accounts/
- Sage Intacct foreign currency revaluation:
  https://www.intacct.com/ia/docs/en_ZA/help_action/Company/Currencies_and_exchange_rates/Currencies/foreign-currency-revaluation-overview.htm
- Dynamics 365 bank reconciliation matching rules:
  https://learn.microsoft.com/en-us/dynamics365/finance/cash-bank-management/set-up-bank-reconciliation-matching-rules
- NetSuite accounts receivable aging:
  https://www.netsuite.com/portal/resource/articles/accounting/accounts-receivable-aging.shtml
- Beancount design: https://beancount.github.io/docs/beancount_design_doc/
- Fowler, reversal adjustment: https://martinfowler.com/eaaDev/ReversalAdjustment.html
