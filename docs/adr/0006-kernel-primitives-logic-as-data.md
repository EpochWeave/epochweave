# 0006. Kernel holds primitives; business logic is data

Status: Accepted, pending human review (owner instruction, 2026-12-20). Date: 2026-12-20.

## Context
The first kernel had a `payroll.rs` with Kenyan statutory logic (PAYE bands, NSSF tiers, SHIF,
housing levy, personal relief). That puts law in compiled code: every change in rates needs a
kernel release, old payslips cannot be recalculated with the rules of their time, tenants cannot
add their own allowances, and the kernel stops being reusable for other countries. We are building
a custom system: what a business can differ on must be data it can define.

## Decision
Four layers:
1. **Rust kernel**: generic, parameterized building blocks only: `bands.progressive`,
   `percentage.capped` (floor, ceiling, minimum, maximum), `adjustments.apply` (ordered percent,
   fixed and set steps, optional floor at zero), rounding with mode and increment as parameters,
   `document.compute`, `tax.line`, `pricing.resolve`, `stock.cost` (FIFO/average),
   `money.allocate`, `prorate`, `period.days`. No country, industry, statutory, company or product
   names, rates, bands, thresholds or codes. `tools/scripts/check-kernel-purity.mjs` greps for them.
2. **ZEN engine**: embedded and never modified (ADR 0007).
3. **Rules as data**: ZEN decision models in metadata, with `group`, `effectiveFrom` and
   `effectiveTo`, versioned through the change pipeline. They return the parameters for kernel
   building blocks. A calculation for a date uses the version in force on that date.
4. **Wasm custom code** via Extism at released extension points.

Escalation order: kernel parameters -> decision model -> Wasm step -> a new generic kernel building
block, only through its own work package with an ADR and human review.

Payroll is restructured accordingly:
- `payroll.rs` is deleted. The kernel keeps only the generic maths.
- The `payroll` module is country-neutral. It holds the order of a payslip (earnings, items,
  contributions, taxable pay, bands, reliefs, net) and reads two rule groups: `payroll.statutory`
  (one version in force) and `payroll.items` (all in force: allowances and deductions).
- Kenyan rules live in a separate data-only rule pack module, `payroll-ke`, that requires
  `payroll`. (Deviation from the instruction's wording "move Kenya rates into the payroll module":
  a separate pack keeps payroll reusable across countries and lets a partner publish other
  countries' packs without server code.)
- Tenants add company allowances and deductions as tenant-layer decision models, or supply or
  replace statutory versions, without code changes.

## Consequences
- Acceptance tests: kernel purity grep; kernel parity on Node and WASM; hand-calculated Kenyan
  payslips through module rules + kernel; a future-dated version leaves earlier payslips unchanged
  and applies from its date; a tenant housing allowance changes the payslip with no code change.
- Statutory changes become change sets (reviewable, AI-proposable) instead of releases.
- Payroll money results need human approval before merge (AGENTS.md "Never").
