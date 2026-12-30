import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { ResolvedMetadata } from '../src/shared/metadata/metadata';
import { FakeApi } from './fake-api';

const WS = '0190f5a2-0000-7000-8000-000000000001';
const WELCOME = {
  name: 'Welcome deals',
  trigger: { type: 'manual' },
  steps: [{ id: 'wait', type: 'delay', for: 'PT1H' }],
  enabled: true,
};
const metadata = (): ResolvedMetadata => ({
  version: 3,
  modules: [],
  components: [
    {
      id: 'object:crm.deal',
      type: 'object',
      props: { key: 'crm.deal', labelSingular: 'Deal', labelPlural: 'Deals', titleField: 'name' },
      ownership: {},
      definedBy: 'module:crm',
      propSources: {},
    },
    { id: 'workflow:custom.welcome', type: 'workflow', props: WELCOME, ownership: {}, definedBy: 'tenant', propSources: {} },
  ],
  tenantEntries: [],
});

/** The same content with its keys in another order, as the server may give it back. */
const backwards = (props: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(props).reverse());

let api: FakeApi;
/** In place of the server's own answers, for a test that slows one down. */
let held: FakeApi['fetch'] | undefined;
function open(path: string): void {
  render(
    <Providers fetchImpl={(url, init) => (held ?? api.fetch)(url, init)}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </Providers>,
  );
}
const calls = (name: string) => api.calls.filter((c) => c.name === name).map((c) => c.input);
const menu = async (item: string): Promise<void> => {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'More workflow actions' }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};

beforeEach(() => {
  held = undefined;
  api = new FakeApi(metadata());
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('the workflow editor', () => {
  it('saves changes as a draft on its own, keeps them across visits, and discards them from the menu', async () => {
    open(`/w/${WS}/workflows/workflow:custom.welcome`);
    const name = await screen.findByLabelText('Workflow name');
    expect(screen.queryByRole('button', { name: 'Edit as JSON' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Published');
    fireEvent.change(name, { target: { value: 'Welcome new deals' } });
    expect(screen.getByRole('status').textContent).toBe('Unsaved changes');
    await waitFor(
      () => {
        expect(calls('workflows.saveDraft')).toEqual([
          { workflow: 'workflow:custom.welcome', props: { name: 'Welcome new deals', trigger: { type: 'manual' }, steps: WELCOME.steps } },
        ]);
      },
      { timeout: 3000 },
    );
    expect(await screen.findByText(/^Draft saved/)).toBeTruthy();
    expect(screen.getByText('Unpublished changes')).toBeTruthy();
    cleanup();

    open(`/w/${WS}/workflows/workflow:custom.welcome`);
    expect((await screen.findByLabelText<HTMLInputElement>('Workflow name')).value).toBe('Welcome new deals');
    await menu('Discard changes');
    expect((await screen.findByLabelText<HTMLInputElement>('Workflow name')).value).toBe('Welcome deals');
    await waitFor(() => {
      expect(calls('workflows.discardDraft')).toEqual([{ workflow: 'workflow:custom.welcome' }]);
    });
    expect(api.workflowDrafts).toEqual({});
  });

  it('saves now with Ctrl+S, publishes and drops the draft, and turns the workflow off from the menu', async () => {
    open(`/w/${WS}/workflows/workflow:custom.welcome`);
    fireEvent.change(await screen.findByLabelText('Workflow name'), { target: { value: 'Welcome every deal' } });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => {
      expect(calls('workflows.saveDraft')).toHaveLength(1);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(api.calls.find((c) => c.name === 'metadata.apply')?.input).toMatchObject({
        changeSet: {
          ops: [{ entry: { op: 'define', id: 'workflow:custom.welcome', props: { name: 'Welcome every deal', enabled: true } } }],
        },
      });
    });
    await waitFor(() => {
      expect(calls('workflows.discardDraft')).toEqual([{ workflow: 'workflow:custom.welcome' }]);
    });
    await menu('Turn off');
    await waitFor(() => {
      expect(api.calls.filter((c) => c.name === 'metadata.apply').at(-1)?.input).toMatchObject({
        changeSet: { title: 'Turn off workflow Welcome deals', ops: [{ entry: { props: { enabled: false } } }] },
      });
    });
  });

  it('gives a new workflow its id on the first save and lists it as not published; duplicates one as a draft', async () => {
    open(`/w/${WS}/workflows/new`);
    fireEvent.change(await screen.findByLabelText('Workflow name'), { target: { value: 'Follow up quotes' } });
    await waitFor(
      () => {
        expect(calls('workflows.saveDraft')[0]).toMatchObject({
          workflow: 'workflow:custom.followUpQuotes',
          props: { name: 'Follow up quotes' },
        });
      },
      { timeout: 3000 },
    );
    cleanup();
    open(`/w/${WS}/workflows`);
    expect(await screen.findByText('Not published yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Follow up quotes' })).toBeTruthy();
    cleanup();

    open(`/w/${WS}/workflows/workflow:custom.welcome`);
    await screen.findByLabelText('Workflow name');
    await menu('Duplicate');
    await waitFor(() => {
      expect(api.workflowDrafts['workflow:custom.copyOfWelcomeDeals']?.props).toMatchObject({ name: 'Copy of Welcome deals' });
    });
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('Workflow name').value).toBe('Copy of Welcome deals');
    });
    expect(screen.getByText('Not published')).toBeTruthy();
  });

  it('reads the saved draft after a reload, not the one the browser kept with the page', async () => {
    const at = '2026-12-30T08:00:00Z';
    api.workflowDrafts['workflow:custom.welcome'] = { props: { ...WELCOME, name: 'The latest' }, savedAt: at };
    const old = {
      pathname: `/w/${WS}/workflows/workflow:custom.welcome`,
      state: { draft: { props: { ...WELCOME, name: 'The first' }, savedAt: at } },
    };
    render(
      <Providers fetchImpl={api.fetch}>
        <RouterProvider router={createMemoryRouter(routes, { initialEntries: [old] })} />
      </Providers>,
    );
    expect((await screen.findByLabelText<HTMLInputElement>('Workflow name')).value).toBe('The latest');
  });

  it('shows what was published, not the draft it read before the last change', async () => {
    api.workflowDrafts['workflow:custom.welcome'] = { props: { ...WELCOME, name: 'Half way' }, savedAt: '2026-12-30T08:00:00Z' };
    open(`/w/${WS}/workflows/workflow:custom.welcome`);
    const name = await screen.findByLabelText<HTMLInputElement>('Workflow name');
    expect(name.value).toBe('Half way');
    fireEvent.change(name, { target: { value: 'All the way' } });
    // The old draft is dropped only after the page has asked for everything again.
    const answer = api.fetch;
    held = async (url, init) => {
      if (url.includes('workflows.discardDraft')) await new Promise((r) => setTimeout(r, 400));
      return answer(url, init);
    };
    // The server has the new version when the page asks for it again.
    const next = metadata();
    api.metadata = {
      ...next,
      version: 4,
      components: next.components.map((x) => (x.type === 'workflow' ? { ...x, props: backwards({ ...WELCOME, name: 'All the way' }) } : x)),
    };
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    // The new version starts the editor afresh: the box is another one.
    await waitFor(() => {
      expect(screen.getByLabelText('Workflow name')).not.toBe(name);
    });
    expect(screen.getByRole('status').textContent).toBe('Published');
    expect(screen.getByLabelText<HTMLInputElement>('Workflow name').value).toBe('All the way');
    expect(screen.queryByText('Unpublished changes')).toBeNull();
  });

  it('stays as it is through the first save of a new workflow, and takes the fields of a request as they are typed', async () => {
    open(`/w/${WS}/workflows/new`);
    fireEvent.change(await screen.findByLabelText('Workflow name'), { target: { value: 'From the website' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(await screen.findByText('When another system calls it'));
    const box = await screen.findByLabelText<HTMLTextAreaElement>(/^Fields of the request/);
    fireEvent.change(box, { target: { value: 'name te' } });
    expect(box.value).toBe('name te');
    expect(screen.getByText('Not used yet: name te')).toBeTruthy();
    fireEvent.change(box, { target: { value: 'name text' } });
    await waitFor(
      () => {
        expect(calls('workflows.saveDraft').at(-1)).toMatchObject({ props: { trigger: { type: 'webhook', fields: { name: 'text' } } } });
      },
      { timeout: 3000 },
    );
    await screen.findByText(/^Draft saved/);
    // The very same box: the editor was not drawn anew under the person typing.
    expect(screen.getByLabelText(/^Fields of the request/)).toBe(box);
  });

  it('shows a run on its own copy of the workflow: green, red and grey steps, each with its input and output', async () => {
    const definition = {
      name: 'Welcome deals (as it ran)',
      trigger: { type: 'manual' },
      steps: [
        { id: 'note', type: 'recordCreate', object: 'crm.deal', values: { name: { $formula: '"Welcome"' } } },
        {
          id: 'check',
          type: 'branch',
          branches: [
            {
              when: 'TRUE',
              label: 'Big deals',
              steps: [
                { id: 'wait', type: 'delay', for: 'PT1M' },
                { id: 'post', type: 'httpRequest', connection: 'chat', method: 'POST', path: '/messages', body: { text: 'Hello' } },
              ],
            },
          ],
        },
        { id: 'later', type: 'delay', for: 'PT1H' },
      ],
    };
    api.runs = [
      {
        id: 'run-1',
        workflow: 'workflow:custom.welcome',
        status: 'failed',
        startedAt: '2026-12-26T09:00:00Z',
        finishedAt: '2026-12-26T09:01:05Z',
        trigger: { type: 'manual' },
        error: { step: 'check/0/post', code: 'UPSTREAM_FAILED', message: 'chat answered 500' },
        definition,
        steps: [
          {
            path: 'note',
            status: 'done',
            input: { object: 'crm.deal', values: { name: 'Welcome' } },
            output: { id: 'd1', name: 'Welcome' },
            startedAt: '2026-12-26T09:00:00.000Z',
            at: '2026-12-26T09:00:00.120Z',
          },
          { path: 'check#choice', status: 'done', output: 0, at: '2026-12-26T09:00:01Z' },
          {
            path: 'check/0/wait',
            status: 'done',
            input: { until: '2026-12-26T09:01:00Z' },
            output: { waitedUntil: 'x' },
            at: '2026-12-26T09:01:00Z',
          },
          {
            path: 'check/0/post',
            status: 'failed',
            input: { connection: 'chat', method: 'POST', path: '/messages', body: { text: 'Hello' } },
            output: null,
            error: { code: 'UPSTREAM_FAILED', message: 'chat answered 500', details: { status: 500 } },
            at: '2026-12-26T09:01:05Z',
          },
        ],
      },
    ];
    open(`/w/${WS}/workflows/workflow:custom.welcome?run=run-1`);
    const bar = await screen.findByRole('region', { name: 'Run' });
    expect(within(bar).getByText('Failed')).toBeTruthy();
    expect(within(bar).getByText(/Call a web API \(post\) failed: chat answered 500/)).toBeTruthy();
    // The canvas is the run's own copy, each step marked.
    expect(screen.getByRole('button', { name: /Create a record.*Succeeded/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Choose a path.*Failed/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Wait.*Skipped/ })).toBeTruthy();
    // It opens at the step that failed: the error, then what it was given.
    const panel = screen.getByRole('tabpanel', { name: 'This run' });
    expect(await within(panel).findByText('chat answered 500')).toBeTruthy();
    fireEvent.mouseDown(within(panel).getByRole('tab', { name: 'Input' }));
    expect(await within(panel).findByText('What it was given')).toBeTruthy();
    expect(within(panel).getAllByText('"/messages"').length).toBeGreaterThan(0);
    expect(within(panel).getByText('Trigger:')).toBeTruthy();
    expect(within(panel).getByText('note:')).toBeTruthy();
    // Up to the block: what ran inside it.
    fireEvent.click(within(panel).getByRole('button', { name: /Choose a path \(check\)/ }));
    expect(await within(panel).findByText('Big deals')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: /Wait:.*Succeeded/ }));
    expect(await within(screen.getByRole('tabpanel', { name: 'This run' })).findByText(/Wait \(wait\)/)).toBeTruthy();
    // The first step's output, picked on the canvas.
    fireEvent.click(screen.getByRole('button', { name: /Create a record.*Succeeded/ }));
    expect(await within(screen.getByRole('tabpanel', { name: 'This run' })).findByText('Took 120 ms')).toBeTruthy();
    expect(within(screen.getByRole('tabpanel', { name: 'This run' })).getByText('"d1"')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Back to editing' }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Run' })).toBeNull();
    });
  });
});
