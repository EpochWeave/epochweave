# payroll (official module)

Country-neutral payroll. Implements the `payroll@1` contract (`@ew/contracts/payroll`).

The module holds only the order of a payslip:
earnings (basic, entered, rule items) -> gross -> contributions -> taxable pay -> progressive
bands -> reliefs -> net. Every number comes from decision models:

| Rule group          | In force                                                         | Returns                                                          |
| ------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| `payroll.statutory` | one version (latest `effectiveFrom` on or before the period end) | `rounding`, `bands[]`, `contributions[]`, `reliefs[]`            |
| `payroll.items`     | all versions in force                                            | `items[]`: allowances and deductions (fixed or % of basic/gross) |

Shapes: `src/domain/parameters.ts`. Arithmetic: kernel `percentage.capped`, `bands.progressive`,
`adjustments.apply` via `ctx.kernel`. Country rules come from rule packs such as `payroll-ke` or
from the tenant. Tests: `pnpm nx test module-payroll` (installs through the module host).
