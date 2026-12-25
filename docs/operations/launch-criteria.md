# Launch criteria

Everything below holds before the first paying customer. Status as of 2026-12-25.

| Area          | Criterion                                                                                                                                             | Status                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Security      | Outside security review done; every high or critical finding fixed                                                                                    | Open: review pack ready (`docs/security/review-pack.md`)                         |
| Security      | Hardening in ADR 0032 merged and approved                                                                                                             | PR #14 waiting for approval                                                      |
| Security      | No high or critical advisory in runtime dependencies (CI)                                                                                             | Met                                                                              |
| Data          | Point-in-time recovery on, RPO ≤ 5 min                                                                                                                | Open: deployment                                                                 |
| Data          | Restore drill in CI passes; a timed drill on a production copy within 1 h                                                                             | CI met; timed drill open                                                         |
| Performance   | On production hardware, at 40 concurrent users per API instance: reads p95 ≤ 300 ms, writes p95 ≤ 500 ms, errors < 0.1 % (version conflicts excluded) | Floor measured on 2 cores (reads p95 213 ms, writes 374 ms); production run open |
| Performance   | Outbox oldest event < 60 s under that load                                                                                                            | Open                                                                             |
| Observability | Metrics scraped, the alerts in the runbook set up and routed to someone on call                                                                       | Endpoints met; wiring open                                                       |
| Observability | Logs kept 30 days, searchable by request id                                                                                                           | Open: deployment                                                                 |
| Operations    | Runbook followed once end to end on staging (deploy, restore, rotate keys)                                                                            | Open                                                                             |
| Legal         | Terms, privacy notice and data processing agreement published                                                                                         | Open: owner                                                                      |
