import { connectorDefinitionSchema, type ConnectorDefinition, type ConnectorParam, type ConnectorRequest } from '@ew/shared/contracts';
import { parseTemplate, templatePaths, TemplateError } from './template';

/** One problem in a definition, with where it is ("actions.2.request.path"). */
export interface ConnectorIssue {
  readonly path: string;
  readonly message: string;
}

/** Fields OAuth connectors always have when a workspace brings its own app. */
export const OAUTH_APP_FIELDS: readonly ConnectorParam[] = [
  { key: 'clientId', label: 'Client ID', type: 'text', required: true },
  { key: 'clientSecret', label: 'Client secret', type: 'secret', required: true },
];

/** The names each template root offers, or 'any' for roots whose names come from outside (items, bodies). */
type Names = ReadonlySet<string | number> | 'any';
type Roots = Readonly<Record<string, Names>>;

/**
 * Check a definition fully: its shape, then every template (it parses, and reads only names that
 * exist where it is used), unique keys, and references between parts. Returns the definition with
 * defaults filled in when there are no issues.
 */
export function checkConnectorDefinition(input: unknown): { definition?: ConnectorDefinition; issues: ConnectorIssue[] } {
  const parsed = connectorDefinitionSchema.safeParse(input);
  if (!parsed.success)
    return {
      issues: parsed.error.issues.slice(0, 50).map((i) => ({ path: i.path.join('.') || '(definition)', message: i.message })),
    };
  const d = parsed.data;
  const issues: ConnectorIssue[] = [];
  const add = (path: string, message: string): void => {
    issues.push({ path, message });
  };
  const dupes = (list: readonly { key: string }[], where: string): void => {
    const seen = new Set<string>();
    list.forEach((x, i) => {
      if (seen.has(x.key)) add(`${where}.${String(i)}.key`, `${x.key} is used twice`);
      seen.add(x.key);
    });
  };
  dupes(d.fields, 'fields');
  dupes(d.permissions, 'permissions');
  dupes(d.actions, 'actions');
  dupes(d.triggers, 'triggers');
  dupes(d.environments ?? [], 'environments');
  dupes(d.groups, 'groups');
  const groupKeys = new Set(d.groups.map((g) => g.key));
  d.actions.forEach((x, i) => {
    if (x.group !== undefined && !groupKeys.has(x.group)) add(`actions.${String(i)}.group`, `There is no group ${x.group}`);
  });
  d.triggers.forEach((x, i) => {
    if (x.group !== undefined && !groupKeys.has(x.group)) add(`triggers.${String(i)}.group`, `There is no group ${x.group}`);
  });

  const fieldNames = new Set<string | number>(d.fields.map((f) => f.key));
  if (d.auth.type === 'oauth2') for (const f of OAUTH_APP_FIELDS) fieldNames.add(f.key);
  const permissionKeys = new Set(d.permissions.map((p) => p.key));
  const connection: Names = new Set(['environment', 'name']);
  const auth: Names = new Set(['token']);
  const set = (xs: readonly (string | number)[]): Names => new Set(xs);

  const check = (src: string | undefined, path: string, roots: Roots): void => {
    if (src === undefined || !src.includes('{{')) return;
    try {
      for (const p of templatePaths(parseTemplate(src))) {
        const names = roots[p.root];
        if (names === undefined) {
          const offered = Object.keys(roots);
          add(path, `${p.root} cannot be used here${offered.length > 0 ? ` (use ${offered.join(', ')})` : ''}`);
        } else if (names !== 'any' && p.name !== undefined && !names.has(p.name)) add(path, `${p.root}.${String(p.name)} does not exist`);
      }
    } catch (e) {
      if (!(e instanceof TemplateError)) throw e;
      add(path, e.message);
    }
  };
  const json = (value: unknown, path: string, roots: Roots): void => {
    if (typeof value === 'string') check(value, path, roots);
    else if (Array.isArray(value))
      value.forEach((v, i) => {
        json(v, `${path}.${String(i)}`, roots);
      });
    else if (value !== null && typeof value === 'object') for (const [k, v] of Object.entries(value)) json(v, `${path}.${k}`, roots);
  };
  const request = (r: ConnectorRequest, path: string, roots: Roots): void => {
    check(r.path, `${path}.path`, roots);
    if (!r.path.includes('{{') && !r.path.startsWith('/') && !/^https:\/\//.test(r.path))
      add(`${path}.path`, 'Start with / (under the base URL) or give a full https address');
    for (const [k, v] of Object.entries(r.query ?? {})) check(v, `${path}.query.${k}`, roots);
    for (const [k, v] of Object.entries(r.headers ?? {})) {
      check(v, `${path}.headers.${k}`, roots);
      // The token request itself may sign with a header; everything after it is signed by the platform.
      if (/^(host|content-length|cookie)$/i.test(k) || (/^authorization$/i.test(k) && 'auth' in roots && d.auth.type !== 'none'))
        add(`${path}.headers.${k}`, `The ${k} header is set by the platform`);
    }
    if (r.body !== undefined) {
      if (r.method === 'GET') add(`${path}.body`, 'GET requests have no body');
      json(r.body, `${path}.body`, roots);
    }
  };
  const base = { fields: set([...fieldNames]), connection };

  // Where requests go.
  check(d.baseUrl, 'baseUrl', base);
  d.environments?.forEach((e, i) => {
    check(e.baseUrl, `environments.${String(i)}.baseUrl`, base);
  });
  for (const [path, url] of [
    ['baseUrl', d.baseUrl],
    ...(d.environments ?? []).map((e, i) => [`environments.${String(i)}.baseUrl`, e.baseUrl]),
  ])
    if (url !== undefined && !url.startsWith('{{') && !/^https:\/\//.test(url)) add(path ?? 'baseUrl', 'Use an https address');

  // Sign-in.
  const a = d.auth;
  if (a.type === 'apiKey') check(a.value, 'auth.value', base);
  if (a.type === 'bearer') check(a.token, 'auth.token', base);
  if (a.type === 'basic') {
    check(a.username, 'auth.username', base);
    check(a.password, 'auth.password', base);
  }
  if (a.type === 'oauth2') {
    if (a.grant === 'authorizationCode' && a.authorizeUrl === undefined) add('auth.authorizeUrl', 'Signing in needs an authorize URL');
    check(a.authorizeUrl, 'auth.authorizeUrl', base);
    check(a.tokenUrl, 'auth.tokenUrl', base);
    for (const [k, v] of Object.entries(a.authorizeParams ?? {})) check(v, `auth.authorizeParams.${k}`, base);
    for (const [k, v] of Object.entries(a.tokenParams ?? {})) check(v, `auth.tokenParams.${k}`, base);
    if (a.apply) check(a.apply.value, 'auth.apply.value', { ...base, auth });
  }
  if (a.type === 'tokenExchange') {
    request(a.request, 'auth.request', base);
    check(a.apply.value, 'auth.apply.value', { ...base, auth });
  }
  d.fields.forEach((f, i) => {
    if (f.type === 'select' && (f.options?.length ?? 0) === 0) add(`fields.${String(i)}.options`, 'A choice needs options');
  });

  // Actions.
  d.actions.forEach((act, i) => {
    const at = `actions.${String(i)}`;
    if (act.permission !== undefined && !permissionKeys.has(act.permission))
      add(`${at}.permission`, `There is no permission ${act.permission}`);
    if (act.kind === 'read' && act.destructive === true) add(`${at}.destructive`, 'A read action cannot be destructive');
    dupes(act.input, `${at}.input`);
    act.input.forEach((p, j) => {
      if (p.type === 'secret') add(`${at}.input.${String(j)}.type`, 'Secrets belong in the connection fields, not action inputs');
      if (p.type === 'select' && (p.options?.length ?? 0) === 0) add(`${at}.input.${String(j)}.options`, 'A choice needs options');
    });
    const inputs = set(act.input.map((p) => p.key));
    const vars: string[] = [];
    for (const [k, v] of Object.entries(act.vars ?? {})) {
      check(v, `${at}.vars.${k}`, { ...base, auth, input: inputs, vars: set(vars) });
      vars.push(k);
    }
    request(act.request, `${at}.request`, { ...base, auth, input: inputs, vars: set(vars) });
    dupes(act.output?.fields ?? [], `${at}.output.fields`);
  });

  // Triggers.
  d.triggers.forEach((t, i) => {
    const at = `triggers.${String(i)}`;
    if (t.permission !== undefined && !permissionKeys.has(t.permission)) add(`${at}.permission`, `There is no permission ${t.permission}`);
    dupes(t.input, `${at}.input`);
    dupes(t.output, `${at}.output`);
    const inputs = set(t.input.map((p) => p.key));
    if (t.kind === 'poll') {
      const vars: string[] = [];
      const state: Names = new Set(['lastPolledAt']);
      for (const [k, v] of Object.entries(t.vars ?? {})) {
        check(v, `${at}.vars.${k}`, { ...base, auth, input: inputs, vars: set(vars), state });
        vars.push(k);
      }
      request(t.request, `${at}.request`, { ...base, auth, input: inputs, vars: set(vars), state });
    } else {
      if (t.signature) {
        check(t.signature.secret, `${at}.signature.secret`, base);
        check(t.signature.signed, `${at}.signature.signed`, { ...base, body: 'any', headers: 'any' });
      }
      if (t.respond) json(t.respond.body, `${at}.respond.body`, { body: 'any', headers: 'any' });
    }
  });

  if (d.test) request(d.test.request, 'test.request', { ...base, auth });
  return issues.length > 0 ? { issues } : { definition: d, issues };
}
