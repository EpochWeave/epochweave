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
      sha256: 'ca6505232b71db7cb076d267597c29f50ab024fc437bc12621671b34d3176f8c',
      limits: { memoryMb: 4, timeoutMs: 1000 },
      points: [
        { id: 'stamp', point: 'record.prepare', export: 'prepare', object: 'fixturewasm.note', reads: [] },
        { id: 'screen', point: 'record.validate', export: 'validate', object: 'fixturewasm.note', reads: [] },
        { id: 'calculate', point: 'workflow.step', export: 'step', label: 'Run a model', reads: [] },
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
