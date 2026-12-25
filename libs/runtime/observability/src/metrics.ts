type Labels = Readonly<Record<string, string>>;

const NAME = /^[a-z_][a-z0-9_]*$/;

function key(labels: Labels): string {
  return Object.keys(labels)
    .sort()
    .map((k) => `${k}="${(labels[k] ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`)
    .join(',');
}

function line(name: string, labelText: string, value: number): string {
  return `${name}${labelText === '' ? '' : `{${labelText}}`} ${String(value)}`;
}

interface Metric {
  readonly name: string;
  render(): string[];
}

export class Counter implements Metric {
  private readonly values = new Map<string, number>();
  constructor(
    readonly name: string,
    private readonly help: string,
  ) {}

  inc(labels: Labels = {}, by = 1): void {
    const k = key(labels);
    this.values.set(k, (this.values.get(k) ?? 0) + by);
  }

  render(): string[] {
    return [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`, ...[...this.values].map(([k, v]) => line(this.name, k, v))];
  }
}

/** A value read when metrics are scraped, such as a pool's open connections or a queue's length. */
export class Gauge implements Metric {
  private readonly values = new Map<string, number>();
  constructor(
    readonly name: string,
    private readonly help: string,
    private readonly collect?: () => readonly { labels?: Labels; value: number }[],
  ) {}

  set(value: number, labels: Labels = {}): void {
    this.values.set(key(labels), value);
  }

  render(): string[] {
    for (const s of this.collect?.() ?? []) this.set(s.value, s.labels);
    return [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} gauge`, ...[...this.values].map(([k, v]) => line(this.name, k, v))];
  }
}

export class Histogram implements Metric {
  private readonly series = new Map<string, { buckets: number[]; sum: number; count: number }>();
  constructor(
    readonly name: string,
    private readonly help: string,
    private readonly bounds: readonly number[],
  ) {}

  observe(value: number, labels: Labels = {}): void {
    const k = key(labels);
    let s = this.series.get(k);
    if (!s) this.series.set(k, (s = { buckets: this.bounds.map(() => 0), sum: 0, count: 0 }));
    this.bounds.forEach((b, i) => {
      if (value <= b) s.buckets[i] = (s.buckets[i] ?? 0) + 1;
    });
    s.sum += value;
    s.count += 1;
  }

  render(): string[] {
    const out = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const [k, s] of this.series) {
      const sep = k === '' ? '' : `${k},`;
      this.bounds.forEach((b, i) => out.push(line(`${this.name}_bucket`, `${sep}le="${String(b)}"`, s.buckets[i] ?? 0)));
      out.push(
        line(`${this.name}_bucket`, `${sep}le="+Inf"`, s.count),
        line(`${this.name}_sum`, k, s.sum),
        line(`${this.name}_count`, k, s.count),
      );
    }
    return out;
  }
}

/** Seconds; covers a fast cached read up to a slow report. */
export const LATENCY_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const;

/** A process's metrics in the Prometheus text format (no client library needed). */
export class Metrics {
  private readonly metrics = new Map<string, Metric>();

  private add<T extends Metric>(m: T): T {
    if (!NAME.test(m.name)) throw new Error(`Metric name "${m.name}" is not a Prometheus name`);
    if (this.metrics.has(m.name)) throw new Error(`Metric "${m.name}" is registered twice`);
    this.metrics.set(m.name, m);
    return m;
  }

  counter(name: string, help: string): Counter {
    return this.add(new Counter(name, help));
  }

  gauge(name: string, help: string, collect?: () => readonly { labels?: Labels; value: number }[]): Gauge {
    return this.add(new Gauge(name, help, collect));
  }

  histogram(name: string, help: string, bounds: readonly number[] = LATENCY_BUCKETS): Histogram {
    return this.add(new Histogram(name, help, bounds));
  }

  render(): string {
    return [...this.metrics.values()].flatMap((m) => m.render()).join('\n') + '\n';
  }
}
