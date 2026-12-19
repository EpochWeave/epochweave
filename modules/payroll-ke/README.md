# payroll-ke (official rule pack, data only)

Kenyan statutory payroll rules for the `payroll` module: PAYE bands, NSSF tiers I and II, SHIF
(with minimum), Affordable Housing Levy and personal relief, as one effective-dated decision model
in group `payroll.statutory` (version from 2025-02-01). No server code.

A change in law is a new rule version with a later `effectiveFrom`, published through the change
pipeline; payslips for earlier periods keep the version that was in force.

Tests (`pnpm nx test module-payroll-ke`) install `payroll-ke` (which pulls in `payroll`) and check
hand-calculated payslips, effective dating and a tenant housing allowance.
