# Writing extensions (Wasm plugins)

A module's logic, beyond metadata and calculation models, runs as a WebAssembly plugin at
released extension points. Partner modules can ship nothing else. Design: ADR 0013.

## Package

```ts
// src/module.ts
export default defineModule({
  manifest: {
    // ...
    extensions: {
      file: 'src/plugin.wasm',
      sha256: '<hex of the file>',
      limits: { memoryMb: 16, timeoutMs: 1000 }, // at most 64 MB and 5 s
      points: [
        { id: 'stamp', point: 'record.prepare', export: 'prepare', object: 'acme.order' },
        { id: 'check', point: 'record.validate', export: 'validate', object: 'acme.order', reads: ['acme.customer'] },
        { id: 'score', point: 'workflow.step', export: 'score' },
      ],
    },
  },
  layer: [/* metadata */],
});
```

Build the plugin with any [Extism PDK](https://extism.org/docs/concepts/pdk). Each exported function
reads JSON input and writes JSON output.

| Point             | Input                                 | Output                                  |
| ----------------- | ------------------------------------- | --------------------------------------- |
| `record.prepare`  | `{ object, action, values, before? }` | `{ values: { field: value } }`          |
| `record.validate` | `{ object, action, values, before? }` | `{ errors: [{ field?, message }] }`     |
| `workflow.step`   | the step's `input`                    | any JSON (declare `outputs` to type it) |

Values use the logic engine's JSON: numbers as decimal text, money as `{ amount, currency }`,
dates as `YYYY-MM-DD`.

## Host functions (namespace `extism:host/user`)

Each takes and returns a JSON string in Extism memory. Replies are `{ "ok": ... }` or
`{ "error": "..." }`.

- `ew_log({ level, message })`: a log line (at most 50 per call).
- `ew_model({ model, input })`: evaluate a calculation model of the workspace.
- `ew_records({ object, filter?, limit? })`: read records of an object listed in `reads`, with the
  access of the person whose action led to the call (at most 50).
- `ew_http({ connection, method, path, query?, headers?, body? })`: call one of the workspace's
  web API connections (only for points that declare `network: true`). The connection adds its
  own authentication; the platform's network guard applies. Reply `{ ok: { status, ok, headers, body } }`.
  This is how provider modules (SMS, WhatsApp, payments) talk to their providers.

## Limits

No files, no direct network (only `ew_http` through connections), no WASI. Memory is capped by the host (you need not set a maximum). A call
past its deadline is stopped. State does not survive between workspaces; do not rely on it at all.
