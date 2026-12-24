# Report blocks

Status: built (2026-12-24). Replaces the single-shape report of ADR 0022 with reports built from
datasets and visual blocks, the way record pages are built from layout blocks. Decision: ADR 0024.
Design: the "Reports" row of the design canvas (profit and loss, sales analysis, edit mode).

## 1. What established tools do

- Metabase keeps the question (the data) apart from the visualization, suggests a chart from the
  shape of the result, and lets every chart be read as a table. Its catalogue: number, trend,
  progress, gauge, table, pivot table, line, bar, area, combo, funnel, map.
- Superset's big number with trendline is the KPI with sparkline; its charts (built on ECharts)
  include heatmap, treemap, sunburst, waterfall, gauge and sankey.
- Odoo's reporting is graph (bar, line, pie) and pivot views over grouped records, with comparison
  periods and an Excel download of the pivot.

What this means here: a report holds named **datasets** (what is counted and added up, grouped how)
and **blocks** (how a dataset is shown). Blocks can change kind without touching the data, so a
person can turn a bar chart into a table or a line chart in one click.

## 2. The report component

```
report:<ns>.<name>
  name, description?, icon?
  period: range | asOf | none        what the period control picks (none: no period)
  defaultPeriod?: preset             thisMonth, lastMonth, thisQuarter, lastQuarter, thisYear,
                                     lastYear, last30Days, last90Days, last12Months (range);
                                     today, endOfLastMonth, endOfLastQuarter, endOfLastYear (as of)
  compare?: none | previous | lastYear   what the page opens comparing with; people can change it
  datasets: { <id>: dataset }        1 to 12
  blocks: [ block ]                  1 to 40, merged by id like every component's elements
```

### 2.1 Datasets

**groups**: records of one object, grouped and measured.

```
kind: groups
object: <object>
date?: <path>              the date that puts a record in the period ("entry.date"); without it
                           the period does not apply
filter?: [ filter ]        field or relation.field; values may be { days: n } relative to the
                           report's date
dimensions?: [ dimension ] up to 2: { id, field: <path>, bucket?, labelFields? }
                           bucket (date and date-time fields): day | week | month | quarter | year,
                           and weekday | hour (hour only for date-times, in the workspace's time zone)
measures: [ measure ]      1 to 8: { id, label, op, field?, filter? }
                           op: count | sum | avg | min | max | countDistinct
                           field: a field of the object (number or money for sum, avg, min, max;
                           any field for countDistinct; none for count)
                           filter: only the records that pass it count (a conditional measure)
formulas?: [ formula ]     up to 8: { id, label, formula, format? } in the platform's formula
                           language over measure ids and earlier formulas ("grossProfit / revenue
                           * 100"); typed by the engine when the report is saved; format number |
                           percent | money
sort?: { by: <measure or formula id> | key, direction: asc | desc }
top?: 1 to 100             keep the first rows after sorting
other?: true               add up the rest into one "Other" row (sum and count measures only)
cumulative?: [ ids ]       running totals along the first dimension
```

The runner returns rows (keys, labels, values) and a total row computed by the database (so an
average of the whole is exact, not an average of averages), with the comparison period's values
beside them when comparing. A date dimension bucketed by day, week, month, quarter or year on the
dataset's own date is filled in: every bucket of the period appears, empty ones as zero for counts
and sums. Weekday and hour buckets are always complete.

**statement**: the accounting statement shape of ADR 0022 (sections, lines per account, signed
totals, current and comparison columns), kept whole because accountants read statements as tables.

**records**: a list of records: `{ kind: records, object, date?, filter?, fields: [ up to 8 ],
sort?: { field, direction }, limit?: 1 to 100 }`. For "overdue invoices" or "largest payments".

### 2.2 Blocks

```
{ id, kind, title?, description?, dataset?, width?: 3 | 4 | 6 | 8 | 12, position?, hidden?,
  measures?: [ ids ]  (up to 6; default: the dataset's first measure or formula)
  options?: { ... } }
```

| Kind            | Dataset             | Shape it needs                                                             | Options                                                                         |
| --------------- | ------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| kpi             | groups              | any                                                                        | trend (sparkline over the first date dimension), compare, target, lowerIsBetter |
| gauge, progress | groups              | any                                                                        | target (a number or a measure id), required                                     |
| line, area      | groups              | 1 or 2 dimensions                                                          | stacked; a second dimension splits into series (one measure)                    |
| bar, stackedBar | groups              | 1 or 2 dimensions                                                          | horizontal, percent (100% stacked)                                              |
| combo           | groups              | 1 dimension                                                                | lines: measures drawn as lines over the bars                                    |
| donut, treemap  | groups              | 1 dimension                                                                |                                                                                 |
| funnel          | groups              | 1 dimension and 1 measure, or no dimension and 2 to 6 measures (the steps) |                                                                                 |
| heatmap         | groups              | 2 dimensions, 1 measure                                                    |                                                                                 |
| calendar        | groups              | 1 dimension bucketed by day, 1 measure                                     |                                                                                 |
| scatter         | groups              | 1 dimension (the points), 2 or 3 measures (x, y, size)                     |                                                                                 |
| waterfall       | statement or groups | steps: `[{ label, row? , measure?, total? }]`                              |                                                                                 |
| table           | groups or records   | any                                                                        | totals                                                                          |
| pivot           | groups              | 2 dimensions                                                               | totals                                                                          |
| statement       | statement           |                                                                            |                                                                                 |
| text            | none                |                                                                            | text                                                                            |

Every chart can be shown as its table. Clicking a row, bar or slice whose dimension is a relation
opens that record. Formats come from the measure: money shows its currency, percent shows %.

## 3. Running

`reports.run { report, from?, to?, compare? }` returns the report's resolved blocks in order and
each dataset's result. Every query goes through `records.groups`' rules: only records the reader
may read count, on the reported object and on every related object a filter or grouping crosses.
One grouped query per dataset and period, plus one for its totals; formulas are evaluated by the
engine per row. Nothing is stored; reports are always current.

## 4. Editing

The report page's top right is one button group: **Edit | Download | Print**. Edit opens edit mode:
blocks get outlines and handles; people reorder, resize (third, half, two thirds, full), duplicate,
remove and add blocks; the side panel changes the selected block's kind (a picker of every kind),
its measures, grouping, bucket and width. Save writes the report as a checked change (`report`
component, blocks merged by id), so a workspace can change one block of a module's report and keep
the module's updates for the rest. The AI makes and changes reports through the same change.

## 5. Exports

Download: Excel workbook (one sheet per block, real numbers and formats), CSV of the report's
tables. Print: a print stylesheet that keeps the blocks and drops the app around them; the
browser's print dialog saves a PDF.

## 6. Checks (change pipeline)

Every object, path, field, measure, formula (typed by the engine), dataset reference and block
option is checked; a block's kind must fit its dataset's shape (table above); bucket only on date or
date-time fields, hour only on date-times; sums only of numbers and money; at most 2 dimensions.

## 7. Acceptance

1. A groups dataset grouped by month fills every month of the period; counts, sums, averages,
   minimums, maximums and distinct counts are exact; a conditional measure counts only its records.
2. Top 5 with Other gives five rows and one Other row that adds up to the total.
3. A formula (margin as a percentage) is evaluated per row and for the total; a division by zero
   gives an empty value, not an error.
4. Comparing with last year puts last year's values beside this year's, bucket by bucket.
5. Grouping by weekday and hour uses the workspace's time zone.
6. A reader who may see only some records gets totals of those only.
7. The pipeline refuses a block whose kind does not fit its dataset, an unknown measure, a formula
   that does not type, a bucket on a text field.
8. In the browser: every block kind renders; a chart switches to its table; edit mode changes a
   block's kind and width and saves; Excel download has one sheet per block; print hides the app.
9. Accounting's reports are rebuilt on blocks with the same figures as before.
