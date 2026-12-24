# 0024. Reports are datasets shown by blocks

Date: 2026-12-24. Status: accepted (owner asked for custom, visual reports; review pending).

## Context

ADR 0022 gave reports one shape: sections of grouped sums with signed totals, shown as a table. It
fits financial statements, but every report looked the same, there were no charts, and a report
could not count, average or bucket by month. Modules and people need reports of every kind, and the
AI needs to be able to build them as data.

## Decision

- A report is **datasets** plus **blocks** (spec: docs/specs/report-blocks.md). A dataset says what
  is counted and added up and how it is grouped (`groups`), keeps the statement shape
  (`statement`), or lists records (`records`). A block shows one dataset as one of 20 kinds (KPI,
  gauge, progress, line, area, bar, stacked bar, combo, donut, treemap, funnel, heatmap, calendar,
  scatter, waterfall, table, pivot, statement, text). The data and the look are separate, so a
  block changes kind without touching the data.
- Grouped queries gain date buckets (time-zone aware), every aggregate kind, conditional measures,
  sorting and top N. Totals are their own query, so averages and distinct counts of the whole are
  exact.
- Formulas over measures use the platform's one formula language and are typed by the engine when
  the report is saved; evaluation per row is the engine's, never a second calculator.
- Charts are the shadcn chart (Recharts, added by the shadcn CLI, themed by our tokens). Kinds the
  library does not draw well (heatmap, calendar, waterfall, gauge, funnel, treemap) are our own SVG
  or HTML blocks on the same tokens. ECharts (Apache-2.0) stays in reserve for sankey or maps.
- Reports are edited in place (edit mode, side panel) and saved as checked changes, merged by block
  id, like layouts.

## Consequences

- Statements keep their exact table, and gain charts beside them.
- One more dependency (recharts, MIT). Excel export adds exceljs (MIT), loaded only when used.
- Very large datasets remain bounded by grouped queries; WP-28's outbox analytics can feed the same
  blocks later.
