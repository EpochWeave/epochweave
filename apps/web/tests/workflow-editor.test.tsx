import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '../src/app/providers';
import { routes } from '../src/app/router';
import type { ResolvedMetadata } from '../src/domain/metadata';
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

let api: FakeApi;
function open(path: string): void {
  render(
    <Providers fetchImpl={api.fetch}>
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
  api = new FakeApi(metadata());
  window.localStorage.setItem('ew.session', JSON.stringify({ token: 'tok', expiresAt: '2999-01-01T00:00:00Z' }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('the workflow editor', () => {
  it('saves changes as a draft on its own, keeps them across visits, and discards them from the menu', async () => {
    open(`/w/${WS}/builder/workflow/workflow:custom.welcome`);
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

    open(`/w/${WS}/builder/workflow/workflow:custom.welcome`);
    expect((await screen.findByLabelText<HTMLInputElement>('Workflow name')).value).toBe('Welcome new deals');
    await menu('Discard changes');
    expect((await screen.findByLabelText<HTMLInputElement>('Workflow name')).value).toBe('Welcome deals');
    await waitFor(() => {
      expect(calls('workflows.discardDraft')).toEqual([{ workflow: 'workflow:custom.welcome' }]);
    });
    expect(api.workflowDrafts).toEqual({});
  });

  it('saves now with Ctrl+S, publishes and drops the draft, and turns the workflow off from the menu', async () => {
    open(`/w/${WS}/builder/workflow/workflow:custom.welcome`);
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
    open(`/w/${WS}/builder/workflow/new`);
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
    open(`/w/${WS}/builder/~/workflows`);
    expect(await screen.findByText('Not published yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Follow up quotes' })).toBeTruthy();
    cleanup();

    open(`/w/${WS}/builder/workflow/workflow:custom.welcome`);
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
});
