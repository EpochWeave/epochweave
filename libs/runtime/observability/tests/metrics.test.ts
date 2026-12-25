import { describe, expect, it } from 'vitest';
import { Metrics } from '../src';

describe('metrics', () => {
  it('renders counters, gauges and histograms in the Prometheus text format', () => {
    const m = new Metrics();
    const requests = m.counter('ew_http_requests_total', 'Requests answered');
    requests.inc({ method: 'GET', status: '200' });
    requests.inc({ status: '200', method: 'GET' });
    m.gauge('ew_queue', 'Waiting items', () => [{ value: 7 }]);
    const latency = m.histogram('ew_latency_seconds', 'Latency', [0.1, 1]);
    latency.observe(0.05, { route: '/a' });
    latency.observe(0.5, { route: '/a' });
    expect(m.render()).toBe(
      [
        '# HELP ew_http_requests_total Requests answered',
        '# TYPE ew_http_requests_total counter',
        'ew_http_requests_total{method="GET",status="200"} 2',
        '# HELP ew_queue Waiting items',
        '# TYPE ew_queue gauge',
        'ew_queue 7',
        '# HELP ew_latency_seconds Latency',
        '# TYPE ew_latency_seconds histogram',
        'ew_latency_seconds_bucket{route="/a",le="0.1"} 1',
        'ew_latency_seconds_bucket{route="/a",le="1"} 2',
        'ew_latency_seconds_bucket{route="/a",le="+Inf"} 2',
        'ew_latency_seconds_sum{route="/a"} 0.55',
        'ew_latency_seconds_count{route="/a"} 2',
        '',
      ].join('\n'),
    );
  });

  it('escapes label values and refuses bad or repeated names', () => {
    const m = new Metrics();
    m.counter('ew_x_total', 'x').inc({ path: 'a"b\\c\nd' });
    expect(m.render()).toContain('ew_x_total{path="a\\"b\\\\c\\nd"} 1');
    expect(() => m.counter('ew_x_total', 'again')).toThrow(/twice/);
    expect(() => m.counter('Bad-Name', 'x')).toThrow(/Prometheus/);
  });
});
