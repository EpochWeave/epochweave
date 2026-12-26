import type { ConnectorAction, ConnectorParam, ConnectorRequest } from '@ew/shared/contracts';
import { readPath, render, renderJson, type TemplateScope } from './template';

export interface BuiltRequest {
  readonly method: ConnectorRequest['method'];
  readonly url: URL;
  readonly headers: Record<string, string>;
  readonly body?: string;
}

export class ConnectorInputError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(problems.join('; '));
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Check and convert values against declared params: numbers from numeric text, required values,
 * choices, defaults. Unknown keys are dropped. Throws ConnectorInputError listing every problem.
 */
export function normalizeParams(params: readonly ConnectorParam[], raw: unknown): Record<string, unknown> {
  const given = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const p of params) {
    let v = Object.hasOwn(given, p.key) ? given[p.key] : undefined;
    if (v === undefined || v === null || v === '') v = p.default;
    if (v === undefined || v === null || v === '') {
      if (p.required === true) problems.push(`${p.label} is required`);
      continue;
    }
    const bad = (what: string): void => {
      problems.push(`${p.label} must be ${what}`);
    };
    switch (p.type) {
      case 'number':
      case 'integer': {
        const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
        if (!Number.isFinite(n) || (p.type === 'integer' && !Number.isInteger(n)))
          bad(p.type === 'integer' ? 'a whole number' : 'a number');
        else out[p.key] = n;
        break;
      }
      case 'boolean':
        if (typeof v === 'boolean') out[p.key] = v;
        else if (v === 'true' || v === 'false') out[p.key] = v === 'true';
        else bad('yes or no');
        break;
      case 'date':
        if (typeof v === 'string' && DATE.test(v)) out[p.key] = v;
        else bad('a date (YYYY-MM-DD)');
        break;
      case 'datetime':
        if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) out[p.key] = v;
        else bad('a date and time');
        break;
      case 'select':
        if (typeof v === 'string' && (p.options ?? []).some((o) => o.value === v)) out[p.key] = v;
        else bad(`one of ${(p.options ?? []).map((o) => o.value).join(', ')}`);
        break;
      case 'list': {
        const list = Array.isArray(v)
          ? v
          : typeof v === 'string'
            ? v
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [v];
        if (list.length > 500) bad('at most 500 items');
        else out[p.key] = list.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
        break;
      }
      case 'json':
        out[p.key] = v;
        break;
      default:
        if (typeof v === 'string') out[p.key] = v.slice(0, 100_000);
        else if (typeof v === 'number' || typeof v === 'boolean') out[p.key] = String(v);
        else bad('text');
    }
  }
  if (problems.length > 0) throw new ConnectorInputError(problems);
  return out;
}

/** Work out `vars` in order; each can use the ones before it. */
export function renderVars(vars: Readonly<Record<string, string>> | undefined, scope: TemplateScope): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(vars ?? {})) {
    const value = render(v, { ...scope, values: { ...scope.values, vars: out } });
    if (value !== undefined) out[k] = value;
  }
  return out;
}

const text = (v: unknown): string | undefined =>
  v === undefined || v === null
    ? undefined
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);

/**
 * Render a request. The URL must stay on the base URL's origin (and under its path) or be a full
 * https URL on one of the declared hosts. Throws Error with a reason when it leaves them.
 */
export function buildRequest(req: ConnectorRequest, scope: TemplateScope, baseUrl: string, hosts: readonly string[]): BuiltRequest {
  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const path = text(render(req.path, scope));
  if (path === undefined || path === '') throw new Error('The request path came out empty (a value it needs is missing)');
  let url: URL;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) {
    url = new URL(path);
    if (url.protocol !== 'https:' && url.origin !== base.origin) throw new Error('Full addresses must be https');
    if (url.origin !== base.origin && !hosts.includes(url.hostname)) throw new Error(`${url.hostname} is not one of the connector's hosts`);
  } else {
    url = new URL(path.replace(/^\//, ''), base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new Error('The path leaves the base URL');
  }
  if (url.username || url.password) throw new Error('Addresses may not carry a user name or password');
  for (const [k, v] of Object.entries(req.query ?? {})) {
    const value = text(render(v, scope));
    if (value !== undefined) url.searchParams.set(k, value);
  }
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    const value = text(render(v, scope));
    if (value !== undefined) headers[k.toLowerCase()] = value.replace(/[\r\n]/g, ' ');
  }
  let body: string | undefined;
  if (req.body !== undefined && req.method !== 'GET') {
    const value = renderJson(req.body, scope);
    if (req.bodyType === 'form') {
      const form = new URLSearchParams();
      if (value !== null && typeof value === 'object' && !Array.isArray(value))
        for (const [k, v] of Object.entries(value)) {
          const s = text(v);
          if (s !== undefined) form.set(k, s);
        }
      body = form.toString();
      headers['content-type'] ??= 'application/x-www-form-urlencoded';
    } else {
      body = JSON.stringify(value);
      headers['content-type'] ??= 'application/json';
    }
  }
  return { method: req.method, url, headers, ...(body !== undefined ? { body } : {}) };
}

/** The items at a path: an array as is, one object as one item, nothing as none. */
export function itemsAt(value: unknown, path: string | undefined): unknown[] {
  const v = readPath(value, path);
  if (Array.isArray(v)) return v;
  return v === undefined || v === null ? [] : [v];
}

/** Map an object to declared fields (each read from its path, or its key). */
export function pickFields(value: unknown, fields: readonly ConnectorParam[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = readPath(value, f.path ?? f.key);
    out[f.key] = v === undefined ? null : v;
  }
  return out;
}

/** What an action returns from the answer body: the output path, then its fields when declared. */
export function actionResult(action: ConnectorAction, body: unknown): unknown {
  const data = readPath(body, action.output?.path);
  const fields = action.output?.fields;
  if (!fields || fields.length === 0) return data;
  return Array.isArray(data) ? data.map((d) => pickFields(d, fields)) : pickFields(data, fields);
}

/** The error message an API put in its answer, if the definition says where. */
export function errorMessage(action: ConnectorAction | undefined, body: unknown): string | undefined {
  const at = action?.errors?.messagePath;
  const found = at ? readPath(body, at) : undefined;
  if (typeof found === 'string' && found !== '') return found.slice(0, 500);
  if (body !== null && typeof body === 'object') {
    for (const k of ['message', 'error_description', 'errorMessage', 'error'])
      if (typeof (body as Record<string, unknown>)[k] === 'string') return String((body as Record<string, unknown>)[k]).slice(0, 500);
  }
  return typeof body === 'string' && body !== '' ? body.slice(0, 300) : undefined;
}
