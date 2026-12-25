# @ew/runtime/observability

Process metrics in the Prometheus text format, without a client library: counters, gauges read at
scrape time, histograms, and database pool gauges. The API and the worker expose them at
`/metrics`, behind `METRICS_TOKEN` (ADR 0033).
