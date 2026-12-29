import { formatMoney, setDisplayFormats, UiProvider } from '@ew/ui/components';
import {
  INTERFACE_WIRE,
  listWords,
  orderTotals,
  stopsLine,
  type FromInterface,
  type InterfaceState,
  type OrderLine,
  type ToInterface,
} from '@ew/shared/contracts';
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { defineManifest, LineOf, RowOf, SendOf, ViewProps } from './manifest';
import { Fitting } from './part';
import { Pictures } from './photo';

type AnyManifest = Parameters<typeof defineManifest>[0];
interface Waiting {
  readonly done: () => void;
  readonly failed: (e: Error) => void;
}

const say = (m: FromInterface): void => {
  // The page has an origin of its own, so it cannot name the app's; the app checks who is speaking.
  window.parent.postMessage(m, '*');
};

/** Show an interface in its isolated page: it is given values, and asks the app to save. */
export function runInterface<M extends AnyManifest>(manifest: M, View: ComponentType<ViewProps<M>>): void {
  const root = document.getElementById('root');
  if (root)
    createRoot(root).render(
      <UiProvider>
        <Shown manifest={manifest} View={View as unknown as ComponentType<ViewProps<AnyManifest>>} />
      </UiProvider>,
    );
}

/** Everything a view is given, from what the app last said. */
function propsFrom(manifest: AnyManifest, state: InterfaceState): Omit<ViewProps<AnyManifest>, 'send'> {
  const nameNeed = Object.entries(manifest.needs).find(([, n]) => n.type === 'text')?.[0] ?? '';
  const priceNeed = manifest.sends?.order?.price ?? '';
  const lineOf = ({ row, quantity }: LineOf<AnyManifest>): OrderLine => {
    const cells = row.cells as Readonly<Record<string, unknown>>;
    const name = cells[nameNeed];
    return {
      id: row.id,
      name: typeof name === 'string' ? name : 'Untitled',
      quantity,
      price: Number(cells[priceNeed] ?? 0),
      facts: row.facts,
    };
  };
  return {
    client: state.client,
    today: state.today,
    names: state.names,
    extra: state.extra,
    noun: state.noun,
    taken: state.taken,
    rows: state.rows as unknown as readonly RowOf<AnyManifest>[],
    options: state.options,
    words: (k) => listWords(state.options[k]),
    fitted: (need) => state.fitted.includes(need),
    choices: (need) => state.choices[need] ?? [],
    money: (n) => (n === undefined ? '' : formatMoney({ amount: String(n), currency: state.currency }).replace(/[.,]00$/, '')),
    stops: (row, quantity) => stopsLine(state.rules, row.facts, quantity, state.counts),
    addUp: (lines, answers) =>
      orderTotals(
        lines.map(lineOf),
        state.rules,
        Object.fromEntries(Object.entries(answers as Readonly<Record<string, string | undefined>>).map(([k, v]) => [`~${k}`, v ?? ''])),
      ),
  };
}

function Shown({ manifest, View }: { manifest: AnyManifest; View: ComponentType<ViewProps<AnyManifest>> }): ReactElement | null {
  const [state, setState] = useState<InterfaceState>();
  const waiting = useRef(new Map<number, Waiting>());
  const count = useRef(0);
  const [pictures] = useState(() => new Map<string, { answer: Promise<string | undefined>; done: (src: string | undefined) => void }>());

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
      if (m.type === 'photo') {
        const key = `${m.photo}:${String(m.large)}`;
        pictures.get(key)?.done(m.picture ? URL.createObjectURL(m.picture) : undefined);
        // One that was not ready can be asked for again.
        if (!m.picture) pictures.delete(key);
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
  }, [pictures]);

  const ask = useMemo(
    () =>
      (photo: string, large: boolean): Promise<string | undefined> => {
        const key = `${photo}:${String(large)}`;
        const had = pictures.get(key);
        if (had) return had.answer;
        let done: (src: string | undefined) => void = () => undefined;
        const answer = new Promise<string | undefined>((resolve) => {
          done = resolve;
        });
        pictures.set(key, { answer, done });
        say({ wire: INTERFACE_WIRE, type: 'photo', photo, large });
        return answer;
      },
    [pictures],
  );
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
  const given = useMemo(() => (state ? propsFrom(manifest, state) : undefined), [manifest, state]);
  if (!given) return null;

  const send = (values: SendOf<AnyManifest>, lines: readonly LineOf<AnyManifest>[] = []): Promise<void> =>
    new Promise<void>((done, failed) => {
      const id = count.current++;
      waiting.current.set(id, { done, failed });
      const typed = Object.entries(values as Readonly<Record<string, string | undefined>>);
      say({
        wire: INTERFACE_WIRE,
        type: 'send',
        id,
        values: Object.fromEntries(typed.flatMap(([k, v]) => (v === undefined ? [] : [[k, v]]))),
        lines: lines.map((l) => ({ id: l.row.id, quantity: l.quantity })),
        ...(lines.length > 0 ? { total: given.addUp(lines, values).total } : {}),
      });
    });
  return (
    <Fitting value={fitting}>
      <Pictures value={ask}>
        <View {...given} send={send} />
      </Pictures>
    </Fitting>
  );
}
