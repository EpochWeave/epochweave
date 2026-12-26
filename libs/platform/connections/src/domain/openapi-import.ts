import type {
  ConnectorAction,
  ConnectorAuth,
  ConnectorDefinitionInput,
  ConnectorParam,
  ConnectorParamType,
  ConnectorPermission,
} from '@ew/shared/contracts';

/** An operation found in the document, for the person to pick from. */
export interface ImportedOperation {
  readonly key: string;
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly tag?: string;
  readonly kind: 'read' | 'write';
}

export interface ImportResult {
  /** A draft definition with the selected operations (all when none were selected, up to 300). */
  readonly definition: ConnectorDefinitionInput;
  readonly operations: readonly ImportedOperation[];
  readonly warnings: readonly string[];
}

export class ImportError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? (v as unknown[]) : []);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const MAX_ACTIONS = 300;

/** A key the definition accepts: letters, digits and _, starting with a letter, at most 60. */
export function toName(raw: string, fallback = 'value'): string {
  let s = raw
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  if (!/^[A-Za-z]/.test(s)) s = `${fallback}_${s}`.replace(/_+$/, '');
  return s.slice(0, 60);
}

const cut = (s: string | undefined, n: number): string | undefined =>
  s === undefined ? undefined : s.length > n ? `${s.slice(0, n - 1)}…` : s;
const humanize = (s: string): string => {
  const words = s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Turn an OpenAPI 3 or Swagger 2 document (already parsed from JSON or YAML) into a draft
 * connector. `select` keeps only those operation keys.
 */
export function importOpenApi(doc: unknown, opts: { select?: readonly string[] } = {}): ImportResult {
  if (!isObj(doc)) throw new ImportError('This is not an API description (expected an object)');
  const v3 = typeof doc['openapi'] === 'string' && doc['openapi'].startsWith('3.');
  const v2 = doc['swagger'] === '2.0';
  if (!v3 && !v2) throw new ImportError('Only OpenAPI 3 and Swagger 2 descriptions can be imported');
  const warnings: string[] = [];
  const resolve = (v: unknown, depth = 0): unknown => {
    if (!isObj(v) || typeof v['$ref'] !== 'string') return v;
    if (depth > 8) return {};
    const ref = v['$ref'];
    if (!ref.startsWith('#/')) {
      warnings.push(`Outside reference ${ref} was skipped`);
      return {};
    }
    let cur: unknown = doc;
    for (const part of ref.slice(2).split('/')) {
      const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
      cur = isObj(cur) ? cur[key] : undefined;
    }
    return resolve(cur, depth + 1);
  };
  const schemaOf = (v: unknown, depth = 0): Obj => {
    const s = resolve(v);
    if (!isObj(s)) return {};
    if (Array.isArray(s['allOf']) && depth < 5) {
      const merged: Obj = { type: 'object', properties: {}, required: [] };
      for (const part of s['allOf']) {
        const p = schemaOf(part, depth + 1);
        Object.assign(merged['properties'] as Obj, isObj(p['properties']) ? p['properties'] : {});
        (merged['required'] as unknown[]).push(...arr(p['required']));
      }
      return merged;
    }
    return s;
  };

  const info = isObj(doc['info']) ? doc['info'] : {};
  const title = str(info['title']) ?? 'Imported API';
  const description = str(info['description']);

  // Where requests go.
  const servers: { name: string; url: string }[] = [];
  if (v3 && Array.isArray(doc['servers']))
    for (const s of doc['servers']) {
      if (!isObj(s) || typeof s['url'] !== 'string') continue;
      let url = s['url'];
      const vars = isObj(s['variables']) ? s['variables'] : {};
      url = url.replace(/\{([^}]+)\}/g, (m, name: string) => {
        const d = isObj(vars[name]) ? str(vars[name]['default']) : undefined;
        return d ?? m;
      });
      servers.push({ name: cut(str(s['description']), 120) ?? url, url });
    }
  if (v2 && typeof doc['host'] === 'string') {
    const schemes = Array.isArray(doc['schemes']) ? doc['schemes'] : ['https'];
    if (!schemes.includes('https')) warnings.push('The API does not list https; requests need https');
    servers.push({ name: 'API', url: `https://${doc['host']}${str(doc['basePath']) ?? ''}` });
  }
  const usable = servers.filter((s) => /^https:\/\//.test(s.url) && !/\{/.test(s.url));
  // Without a usable address, people enter it when connecting (self-hosted and local services).
  const askServer = usable.length === 0;
  if (askServer)
    warnings.push(
      servers.length > 0
        ? 'No server address is a full https address, so people enter the address when they connect'
        : 'The description has no server address, so people enter the address when they connect',
    );

  // Sign-in and permissions.
  const schemes = (v3 ? (isObj(doc['components']) ? doc['components']['securitySchemes'] : undefined) : doc['securityDefinitions']) ?? {};
  const schemeEntries = isObj(schemes) ? Object.entries(schemes).map(([k, s]) => [k, resolve(s)] as const) : [];
  const globalSecurity = Array.isArray(doc['security']) ? doc['security'] : [];
  const firstUsed = globalSecurity.flatMap((s) => (isObj(s) ? Object.keys(s) : []))[0];
  const chosen = schemeEntries.find(([k]) => k === firstUsed) ?? schemeEntries[0];
  const fields: ConnectorParam[] = askServer
    ? [{ key: 'server', label: 'Server address', type: 'text', required: true, placeholder: servers[0]?.url ?? 'https://api.example.com' }]
    : [];
  const permissions: ConnectorPermission[] = [];
  const scopePermission = new Map<string, string>();
  let auth: ConnectorAuth = { type: 'none' };
  if (chosen && isObj(chosen[1])) {
    const s = chosen[1];
    const type = s['type'];
    if (type === 'apiKey') {
      const where = s['in'];
      const name = str(s['name']) ?? 'X-Api-Key';
      if (where === 'header' || where === 'query') {
        fields.push({ key: 'apiKey', label: `API key (${name})`, type: 'secret', required: true });
        auth = { type: 'apiKey', in: where, name, value: '{{fields.apiKey}}' };
      } else warnings.push('Cookie API keys are not supported; sign-in was left as none');
    } else if (type === 'http' && String(s['scheme']).toLowerCase() === 'bearer') {
      fields.push({ key: 'token', label: 'Token', type: 'secret', required: true });
      auth = { type: 'bearer', token: '{{fields.token}}' };
    } else if ((type === 'http' && String(s['scheme']).toLowerCase() === 'basic') || type === 'basic') {
      fields.push({ key: 'username', label: 'User name', type: 'text', required: true });
      fields.push({ key: 'password', label: 'Password', type: 'secret', required: true });
      auth = { type: 'basic', username: '{{fields.username}}', password: '{{fields.password}}' };
    } else if (type === 'oauth2') {
      let authorizeUrl: string | undefined;
      let tokenUrl: string | undefined;
      let grant: 'authorizationCode' | 'clientCredentials' = 'authorizationCode';
      let scopes: Obj = {};
      if (v3 && isObj(s['flows'])) {
        const code = s['flows']['authorizationCode'];
        const client = s['flows']['clientCredentials'];
        const flow = isObj(code) ? code : isObj(client) ? client : undefined;
        if (flow) {
          grant = isObj(code) ? 'authorizationCode' : 'clientCredentials';
          authorizeUrl = str(flow['authorizationUrl']);
          tokenUrl = str(flow['tokenUrl']);
          scopes = isObj(flow['scopes']) ? flow['scopes'] : {};
        }
      } else if (v2) {
        grant = s['flow'] === 'application' ? 'clientCredentials' : 'authorizationCode';
        authorizeUrl = str(s['authorizationUrl']);
        tokenUrl = str(s['tokenUrl']);
        scopes = isObj(s['scopes']) ? s['scopes'] : {};
      }
      if (tokenUrl) {
        auth = {
          type: 'oauth2',
          grant,
          ...(grant === 'authorizationCode' && authorizeUrl ? { authorizeUrl } : {}),
          tokenUrl,
          scopeSeparator: ' ',
          pkce: true,
          clientAuth: 'body',
        };
        const used = new Set<string>();
        for (const [scope, desc] of Object.entries(scopes).slice(0, 50)) {
          let key = toName(scope.replace(/^https?:\/\/[^/]+\//, ''), 'scope');
          for (let n = 2; used.has(key); n++) key = `${key.slice(0, 56)}_${String(n)}`;
          used.add(key);
          scopePermission.set(scope, key);
          permissions.push({ key, label: cut(str(desc) ?? scope, 120) ?? scope, scopes: [scope], default: true });
        }
        if (Object.keys(scopes).length > 50) warnings.push('Only the first 50 scopes became permissions');
      } else warnings.push('The OAuth sign-in has no token URL; sign-in was left as none');
    }
  }

  // Groups: one per tag, in the order tags are declared, then as operations use them.
  const groups: { key: string; name: string; description?: string }[] = [];
  const tagInfo = new Map<string, string | undefined>();
  for (const t of arr(doc['tags'])) if (isObj(t) && typeof t['name'] === 'string') tagInfo.set(t['name'], cut(str(t['description']), 500));
  function groupFor(tag: string): string | undefined {
    const known = groups.find((g) => g.name === (cut(tag, 120) ?? tag));
    if (known) return known.key;
    if (groups.length >= 40) return undefined;
    let key = toName(tag.toLowerCase(), 'group');
    for (let n = 2; groups.some((g) => g.key === key); n++) key = `${key.slice(0, 56)}_${String(n)}`;
    const desc = tagInfo.get(tag);
    groups.push({ key, name: cut(tag, 120) ?? key, ...(desc ? { description: desc } : {}) });
    return key;
  }
  for (const t of tagInfo.keys()) groupFor(t);

  // Operations.
  const operations: ImportedOperation[] = [];
  const actions: ConnectorAction[] = [];
  const keys = new Set<string>();
  const paths = isObj(doc['paths']) ? doc['paths'] : {};
  const pick = opts.select ? new Set(opts.select) : undefined;
  for (const [path, rawItem] of Object.entries(paths)) {
    const item = resolve(rawItem);
    if (!isObj(item)) continue;
    const shared = Array.isArray(item['parameters']) ? item['parameters'] : [];
    for (const method of METHODS) {
      const op = item[method];
      if (!isObj(op)) continue;
      let key = toName(str(op['operationId']) ?? `${method}_${path}`, 'op');
      for (let n = 2; keys.has(key); n++) key = `${key.slice(0, 56)}_${String(n)}`;
      keys.add(key);
      const name =
        cut(
          str(op['summary']) ?? (str(op['operationId']) ? humanize(String(op['operationId'])) : `${method.toUpperCase()} ${path}`),
          120,
        ) ?? key;
      const tag = Array.isArray(op['tags']) ? str(op['tags'][0]) : undefined;
      const kind = method === 'get' ? 'read' : 'write';
      operations.push({ key, name, method: method.toUpperCase(), path, kind, ...(tag ? { tag } : {}) });
      if (pick ? !pick.has(key) : actions.length >= MAX_ACTIONS) continue;
      const group = tag !== undefined ? groupFor(tag) : undefined;
      actions.push({ ...buildAction({ key, name, method, path, op, shared, kind }), ...(group !== undefined ? { group } : {}) });
    }
  }
  if (!pick && operations.length > MAX_ACTIONS) warnings.push(`Only the first ${MAX_ACTIONS} of ${operations.length} operations were kept`);

  function paramType(schemaRaw: unknown): { type: ConnectorParamType; options?: { value: string; label: string }[] } {
    const s = schemaOf(schemaRaw);
    const t: unknown = Array.isArray(s['type']) ? arr(s['type']).find((x) => x !== 'null') : s['type'];
    const en = arr(s['enum']).filter((x): x is string => typeof x === 'string');
    if (en.length > 0 && en.length === arr(s['enum']).length)
      return { type: 'select', options: en.slice(0, 200).map((v) => ({ value: v.slice(0, 200), label: v.slice(0, 120) })) };
    if (t === 'integer') return { type: 'integer' };
    if (t === 'number') return { type: 'number' };
    if (t === 'boolean') return { type: 'boolean' };
    if (t === 'array') return { type: 'list' };
    if (t === 'object' || isObj(s['properties'])) return { type: 'json' };
    if (s['format'] === 'date') return { type: 'date' };
    if (s['format'] === 'date-time') return { type: 'datetime' };
    return { type: 'text' };
  }

  function buildAction(a: {
    key: string;
    name: string;
    method: (typeof METHODS)[number];
    path: string;
    op: Obj;
    shared: readonly unknown[];
    kind: 'read' | 'write';
  }): ConnectorAction {
    const input: ConnectorParam[] = [];
    const used = new Set<string>();
    const inputKey = (raw: string): string => {
      let k = toName(raw, 'p');
      for (let n = 2; used.has(k); n++) k = `${k.slice(0, 56)}_${String(n)}`;
      used.add(k);
      return k;
    };
    const query: Record<string, string> = {};
    const headers: Record<string, string> = {};
    let path = a.path;
    let body: unknown;
    let bodyType: 'json' | 'form' | undefined;
    const params = [...a.shared, ...arr(a.op['parameters'])].map((p) => resolve(p));
    const byName = new Map<string, Obj>();
    for (const p of params) if (isObj(p) && typeof p['name'] === 'string') byName.set(`${String(p['in'])}:${p['name']}`, p);
    const form: Record<string, string> = {};
    for (const p of byName.values()) {
      const where = p['in'];
      const name = String(p['name']);
      const desc = cut(str(p['description']), 1000);
      if (where === 'body') {
        body = bodyFrom(p['schema'], p['required'] === true);
        bodyType = 'json';
        continue;
      }
      if (where !== 'path' && where !== 'query' && where !== 'header' && where !== 'formData') continue;
      if (where === 'header' && (/^(authorization|content-type|accept|cookie|host)$/i.test(name) || !/^[A-Za-z0-9-]{1,64}$/.test(name)))
        continue;
      if (where === 'query' && !/^[A-Za-z0-9_.[\]-]{1,100}$/.test(name)) continue;
      const key = inputKey(name);
      const t = paramType(v3 ? p['schema'] : p);
      input.push({
        key,
        label: cut(humanize(name), 120) ?? key,
        type: t.type,
        ...(where === 'path' || p['required'] === true ? { required: true } : {}),
        ...(desc ? { description: desc } : {}),
        ...(t.options ? { options: t.options } : {}),
      });
      if (where === 'path') path = path.split(`{${name}}`).join(`{{urlencode(input.${key})}}`);
      else if (where === 'query') query[name] = t.type === 'list' ? `{{join(input.${key}, ',')}}` : `{{input.${key}}}`;
      else if (where === 'header') headers[name] = `{{input.${key}}}`;
      else form[name] = `{{input.${key}}}`;
    }
    if (Object.keys(form).length > 0) {
      body = form;
      bodyType = 'form';
    }
    if (v3 && a.method !== 'get') {
      const rb = resolve(a.op['requestBody']);
      const content = isObj(rb) && isObj(rb['content']) ? rb['content'] : {};
      const json = Object.entries(content).find(([t]) => /json/i.test(t))?.[1];
      const urlencoded = content['application/x-www-form-urlencoded'];
      const media = isObj(json) ? json : isObj(urlencoded) ? urlencoded : undefined;
      if (media) {
        body = bodyFrom(media['schema'], isObj(rb) && rb['required'] === true);
        bodyType = isObj(json) ? 'json' : 'form';
      } else if (Object.keys(content).length > 0) warnings.push(`${a.key}: only JSON and form bodies are imported`);
    }

    function bodyFrom(raw: unknown, required: boolean): unknown {
      const s = schemaOf(raw);
      const props = isObj(s['properties']) ? s['properties'] : undefined;
      const req = new Set(Array.isArray(s['required']) ? s['required'].filter((x): x is string => typeof x === 'string') : []);
      if (props && Object.keys(props).length <= 50) {
        const out: Record<string, string> = {};
        for (const [prop, ps] of Object.entries(props)) {
          const pschema = schemaOf(ps);
          if (pschema['readOnly'] === true) continue;
          const key = inputKey(used.has(toName(prop, 'p')) ? `body_${prop}` : prop);
          const t = paramType(pschema);
          const desc = cut(str(pschema['description']), 1000);
          input.push({
            key,
            label: cut(humanize(prop), 120) ?? key,
            type: t.type,
            ...(req.has(prop) ? { required: true } : {}),
            ...(desc ? { description: desc } : {}),
            ...(t.options ? { options: t.options } : {}),
          });
          out[prop] = `{{input.${key}}}`;
        }
        return out;
      }
      const key = inputKey('body');
      input.push({ key, label: 'Body', type: 'json', ...(required ? { required: true } : {}), description: 'The request body as JSON' });
      return `{{input.${key}}}`;
    }

    // Typed outputs from the success answer's top-level fields.
    const responses = isObj(a.op['responses']) ? a.op['responses'] : {};
    const okKey = Object.keys(responses).find((k) => /^2\d\d$/.test(k)) ?? (responses['default'] !== undefined ? 'default' : undefined);
    const ok = okKey ? resolve(responses[okKey]) : undefined;
    let outSchema: unknown;
    if (isObj(ok)) {
      if (v3 && isObj(ok['content'])) outSchema = Object.entries(ok['content']).find(([t]) => /json/i.test(t))?.[1];
      outSchema = v3 ? (isObj(outSchema) ? outSchema['schema'] : undefined) : ok['schema'];
    }
    const outFields: ConnectorParam[] = [];
    const os = schemaOf(outSchema);
    if (isObj(os['properties']))
      for (const [prop, ps] of Object.entries(os['properties']).slice(0, 50)) {
        const t = paramType(ps);
        if (t.type === 'json' || t.type === 'list') continue;
        outFields.push({
          key: toName(prop, 'f'),
          label: cut(humanize(prop), 120) ?? prop,
          type: t.type === 'select' ? 'text' : t.type,
          path: prop,
        });
      }
    const dedupedOut = outFields.filter((f, i) => outFields.findIndex((g) => g.key === f.key) === i);

    // The permission for the operation's first OAuth scope.
    const security = Array.isArray(a.op['security']) ? a.op['security'] : globalSecurity;
    const scope = arr(security).flatMap((s) => (isObj(s) ? Object.values(s).flatMap((x) => arr(x)) : []))[0];
    const permission = typeof scope === 'string' ? scopePermission.get(scope) : undefined;

    const description = cut(str(a.op['description']), 2000);
    return {
      key: a.key,
      name: a.name,
      ...(description ? { description } : {}),
      kind: a.kind,
      ...(a.method === 'delete' ? { destructive: true } : {}),
      ...(permission ? { permission } : {}),
      input,
      request: {
        method: a.method.toUpperCase() as ConnectorAction['request']['method'],
        path: path.startsWith('/') ? path : `/${path}`,
        ...(Object.keys(query).length > 0 ? { query } : {}),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        ...(body !== undefined ? { body: body as never } : {}),
        ...(bodyType === 'form' ? { bodyType } : {}),
      },
      ...(dedupedOut.length > 0 ? { output: { fields: dedupedOut } } : {}),
    };
  }

  const key = toName(title.toLowerCase(), 'api')
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const docsUrl = isObj(doc['externalDocs']) ? str(doc['externalDocs']['url']) : undefined;
  const first = usable[0];
  const definition: ConnectorDefinitionInput = {
    schema: 1,
    key: key.length >= 2 ? key : 'imported-api',
    version: '1.0.0',
    name: cut(title, 120) ?? 'Imported API',
    summary: cut(description?.split(/(?<=\.)\s/)[0]?.replace(/[#*_`]/g, '') ?? `${title} API`, 200) ?? `${title} API`,
    ...(description ? { description: cut(description, 4000) } : {}),
    category: 'other',
    ...(docsUrl && /^https?:\/\//.test(docsUrl) ? { docs: docsUrl } : {}),
    ...(usable.length > 1
      ? {
          environments: usable
            .slice(0, 5)
            .map((s, i) => ({ key: toName(i === 0 ? 'primary' : `server_${String(i + 1)}`), name: s.name, baseUrl: s.url })),
        }
      : { baseUrl: first?.url ?? '{{fields.server}}' }),
    fields,
    auth,
    permissions,
    // Only groups some kept action uses.
    groups: groups.filter((g) => actions.some((a) => a.group === g.key)),
    actions,
  };
  return { definition, operations, warnings };
}
