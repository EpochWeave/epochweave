import { defineModule } from '@ew/sdk';

/**
 * Test fixture: a partner module with no server code, whose logic is a Wasm plugin at extension
 * points. It defines a small object and runs code when its records are saved and as a workflow step.
 */
export default defineModule({
  manifest: {
    key: 'fixture-wasm',
    name: 'Fixture: Wasm extensions',
    version: '1.0.0',
    tier: 'partner',
    description: 'Test fixture for extension points.',
    publisher: 'EpochWeave tests',
    extensions: {
      file: 'src/plugin.wasm',
      sha256: '4140f785db0fb178fcf446b09169f2e91a8cf381c97b4fadc6ee07cd5c1001cc',
      limits: { memoryMb: 4, timeoutMs: 1000 },
      points: [
        { id: 'stamp', point: 'record.prepare', export: 'prepare', object: 'fixturewasm.note', reads: [] },
        { id: 'screen', point: 'record.validate', export: 'validate', object: 'fixturewasm.note', reads: [] },
        { id: 'calculate', point: 'workflow.step', export: 'step', label: 'Run a model', reads: [] },
        { id: 'fetch', point: 'workflow.step', export: 'fetch', label: 'Call a web API', reads: [], network: true },
        // Same code without network access: its calls are refused by the host.
        { id: 'fetchDenied', point: 'workflow.step', export: 'fetch', label: 'Call a web API (not allowed)', reads: [] },
      ],
    },
  },
  layer: [
    {
      op: 'define',
      id: 'object:fixturewasm.note',
      type: 'object',
      props: { key: 'fixturewasm.note', labelSingular: 'Note', labelPlural: 'Notes' },
    },
    {
      op: 'define',
      id: 'field:fixturewasm.note.title',
      type: 'field',
      props: { object: 'fixturewasm.note', key: 'title', type: 'text', label: 'Title' },
    },
    {
      op: 'define',
      id: 'field:fixturewasm.note.code',
      type: 'field',
      props: { object: 'fixturewasm.note', key: 'code', type: 'text', label: 'Code' },
    },
  ],
});
