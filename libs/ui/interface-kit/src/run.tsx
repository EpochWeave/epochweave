import { formatMoney, setDisplayFormats, UiProvider } from '@ew/ui/components';
import { INTERFACE_WIRE, type FromInterface, type InterfaceState, type ToInterface } from '@ew/shared/contracts';
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { OptionsOf, RowOf, SendOf, ViewProps } from './manifest';
import { Fitting } from './part';

type Waiting = { readonly done: () => void; readonly failed: (e: Error) => void };

const say = (m: FromInterface): void => {
  // The page has an origin of its own, so it cannot name the app's; the app checks who is speaking.
  window.parent.postMessage(m, '*');
};

/** Show an interface in its isolated page: it is given values, and asks the app to save. */
export function runInterface<M extends Parameters<typeof Shown>[0]['manifest']>(manifest: M, View: ComponentType<ViewProps<M>>): void {
  const root = document.getElementById('root');
  if (root)
    createRoot(root).render(
      <UiProvider>
        <Shown manifest={manifest} View={View as unknown as ComponentType<ViewProps<ShownManifest>>} />
      </UiProvider>,
    );
}

type ShownManifest = Parameters<typeof import('./manifest').defineManifest>[0];

function Shown({ manifest, View }: { manifest: ShownManifest; View: ComponentType<ViewProps<ShownManifest>> }): ReactElement | null {
  const [state, setState] = useState<InterfaceState>();
  const waiting = useRef(new Map<number, Waiting>());
  const count = useRef(0);

  useEffect(() => {
    const hear = (e: MessageEvent<ToInterface | undefined>): void => {
      const m = e.data;
      if (e.source !== window.parent || m?.wire !== INTERFACE_WIRE) return;
      if (m.type === 'show') {
        const html = document.documentElement;
        html.dataset['theme'] = m.state.theme.dark ? 'dark' : 'light';
        for (const [k, v] of Object.entries(m.state.theme.vars)) html.style.setProperty(k, v);
        setDisplayFormats(m.state.formats);
        setState(m.state);
        return;
      }
      const w = waiting.current.get(m.id);
      waiting.current.delete(m.id);
      if (m.ok) w?.done();
      else w?.failed(new Error(m.message ?? 'It was not saved'));
    };
    window.addEventListener('message', hear);
    say({ wire: INTERFACE_WIRE, type: 'ready' });
    return () => {
      window.removeEventListener('message', hear);
    };
  }, []);

  const fitting = useMemo(
    () => ({
      on: state?.fitting.on ?? false,
      ...(state?.fitting.at !== undefined ? { at: state.fitting.at } : {}),
      label: (need: string) => manifest.needs[need]?.label ?? need,
      pick: (need: string) => {
        say({ wire: INTERFACE_WIRE, type: 'pick', need });
      },
    }),
    [state, manifest],
  );
  if (!state) return null;
  return (
    <Fitting value={fitting}>
      <View
        rows={state.rows as unknown as readonly RowOf<ShownManifest>[]}
        options={state.options as OptionsOf<ShownManifest>}
        fitted={(need) => state.fitted.includes(need)}
        choices={(need) => state.choices[need] ?? []}
        client={state.client}
        today={state.today}
        money={(n) => (n === undefined ? '' : formatMoney({ amount: String(n), currency: state.currency }).replace(/[.,]00$/, ''))}
        send={(values: SendOf<ShownManifest>) =>
          new Promise<void>((done, failed) => {
            const id = count.current++;
            waiting.current.set(id, { done, failed });
            const typed = Object.entries(values as Record<string, string | undefined>);
            say({
              wire: INTERFACE_WIRE,
              type: 'send',
              id,
              values: Object.fromEntries(typed.flatMap(([k, v]) => (v === undefined ? [] : [[k, v]]))),
            });
          })
        }
      />
    </Fitting>
  );
}
