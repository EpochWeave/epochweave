import { Button, Checkbox, cn, useToast, Loading, BoxSkeleton, TextSkeleton, skeletonWidth, times } from '@ew/ui/components';
import { ArrowLeft } from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import type { ChangeOp } from '../../shared/metadata/changes';
import { DetailLoading, ModuleDetail } from './details';
import { SetupBar } from './setup-page';
import { type Listing } from '../module-catalog';

/** Modules on offer that a workspace can add: not system ones, not withdrawn, not installed. */
export function useOffer(): { offer: Listing[]; loading: boolean; error: unknown } {
  const { meta } = useWorkspace();
  const list = useRead<{ modules: Listing[] }>('modules.available');
  const installed = new Set(meta.resolved.modules.map((m) => m.key));
  const offer = (list.data?.modules ?? []).filter((m) => m.tier !== 'system' && m.latest !== null && !installed.has(m.key));
  return { offer, loading: list.isLoading, error: list.error };
}

/** The chosen modules with the ones they need, needed ones first, as install steps. */
export function installOrder(keys: readonly string[], offer: readonly Listing[], installed: ReadonlySet<string>): Listing[] {
  const byKey = new Map(offer.map((m) => [m.key, m]));
  const out: Listing[] = [];
  const visit = (key: string): void => {
    if (installed.has(key) || out.some((m) => m.key === key)) return;
    const m = byKey.get(key);
    if (!m) return;
    for (const dep of Object.keys(m.requires)) visit(dep);
    out.push(m);
  };
  for (const k of keys) visit(k);
  return out;
}

/**
 * The catalog: modules on the left to tick, what the selected one adds on the right. Needed modules
 * come along and say why.
 */
export function CatalogBrowser({ chosen, onChange }: { chosen: readonly string[]; onChange: (keys: string[]) => void }): ReactElement {
  const { meta } = useWorkspace();
  const { offer, loading, error } = useOffer();
  const [looking, setLooking] = useState<string>();
  const installed = useMemo(() => new Set(meta.resolved.modules.map((m) => m.key)), [meta]);
  const withNeeds = installOrder(chosen, offer, installed).map((m) => m.key);
  const shown = looking ?? offer[0]?.key;
  if (loading) return <CatalogLoading />;
  if (error) return <ErrorNote error={error} />;
  return (
    <div className="flex min-h-0 flex-1 flex-wrap gap-3">
      <nav aria-label="Modules" className="flex min-h-0 min-w-56 flex-[0_1_20rem] flex-col rounded-2xl bg-paper shadow-sheet">
        <div className="border-b border-rule px-4 py-3.5">
          <b className="font-semibold text-ink">Modules</b>
          <span className="block text-[12.5px] text-ink-muted">All modules are free</span>
        </div>
        {offer.length === 0 ? (
          <p className="p-4 text-sm text-ink-muted">Every module on offer is already in this workspace.</p>
        ) : (
          <ul className="flex-1 overflow-auto p-1.5">
            {offer.map((m) => {
              const on = withNeeds.includes(m.key);
              const needed = on && !chosen.includes(m.key);
              const needs = Object.keys(m.requires)
                .filter((k) => !installed.has(k))
                .map((k) => offer.find((o) => o.key === k)?.name ?? k);
              return (
                <li
                  key={m.key}
                  className={cn(
                    'grid grid-cols-[18px_1fr] items-start gap-2.5 rounded-[9px] px-2.5 py-2.5',
                    shown === m.key && 'bg-ground',
                  )}
                >
                  <Checkbox
                    className="mt-0.5"
                    aria-label={`Add ${m.name}`}
                    checked={on}
                    disabled={needed}
                    onCheckedChange={(v) => {
                      onChange(v === true ? [...chosen, m.key] : chosen.filter((k) => k !== m.key));
                    }}
                  />
                  <button
                    type="button"
                    className="min-w-0 text-left"
                    aria-current={shown === m.key ? 'true' : undefined}
                    onClick={() => {
                      setLooking(m.key);
                    }}
                  >
                    <span className="block font-semibold text-ink">{m.name}</span>
                    <span className="line-clamp-2 block text-[12.5px] leading-snug text-ink-muted">{m.summary ?? m.description}</span>
                    {needed ? (
                      <span className="mt-1 block text-xs text-ink-muted">Added because another module needs it</span>
                    ) : needs.length > 0 ? (
                      <span className="mt-1 block text-xs text-ink-muted">Needs {needs.join(' and ')}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>
      {shown !== undefined ? <ModuleDetail key={shown} moduleKey={shown} /> : null}
    </div>
  );
}

/** The catalog on its way: its list of modules, and the first one beside it. */
function CatalogLoading(): ReactElement {
  return (
    <div className="flex min-h-0 flex-1 flex-wrap gap-3">
      <Loading label="Loading modules" className="flex min-h-0 min-w-56 flex-[0_1_20rem] flex-col rounded-2xl bg-paper shadow-sheet">
        <div className="border-b border-rule px-4 py-3.5">
          <b className="font-semibold text-ink">Modules</b>
          <span className="block text-[12.5px] text-ink-muted">All modules are free</span>
        </div>
        <div className="p-1.5">
          {times(7).map((n) => (
            <div key={n} className="grid grid-cols-[18px_1fr] items-start gap-2.5 px-2.5 py-2.5">
              <BoxSkeleton className="mt-0.5 size-4 rounded-[4px] opacity-60" />
              <div className="min-w-0">
                <TextSkeleton className={skeletonWidth(n)} />
                <div className="text-[12.5px] leading-snug">
                  <TextSkeleton className="w-full opacity-60" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </Loading>
      <DetailLoading />
    </div>
  );
}

/** Onboarding's catalog path: tick modules, see what each adds, add them in one change. */
export function Catalog({ onBack }: { onBack: () => void }): ReactElement {
  const { id, meta } = useWorkspace();
  const { offer } = useOffer();
  const [chosen, setChosen] = useState<string[]>([]);
  const apply = useWrite<{ expectedVersion: number; changeSet: { title: string; source: 'user'; ops: ChangeOp[] } }>('metadata.apply');
  const confirm = useWrite<{ step: 'work' }>('setup.confirm');
  const navigate = useNavigate();
  const toast = useToast();
  const installed = new Set(meta.resolved.modules.map((m) => m.key));
  const order = installOrder(chosen, offer, installed);
  const add = (): void => {
    apply.mutate(
      {
        expectedVersion: meta.version,
        changeSet: {
          title: `Add ${order.map((m) => m.name).join(', ')}`,
          source: 'user',
          ops: order.flatMap((m) => (m.latest !== null ? [{ op: 'installModule' as const, module: m.key, version: m.latest }] : [])),
        },
      },
      {
        onSuccess: () => {
          confirm.mutate(
            { step: 'work' },
            {
              onSuccess: () => {
                toast({ tone: 'settled', message: `Added ${order.map((m) => m.name).join(', ')}` });
                void navigate(`/w/${id}`);
              },
            },
          );
        },
      },
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ground">
      <SetupBar subtitle="Step 4 of 4, what you do" />
      <div className="flex min-h-0 flex-1 flex-col px-3">
        <CatalogBrowser chosen={chosen} onChange={setChosen} />
      </div>
      <footer className="flex flex-wrap items-center gap-3 px-5 py-3">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft aria-hidden />
          Back
        </Button>
        {(apply.error ?? confirm.error) ? <ErrorNote error={apply.error ?? confirm.error} /> : null}
        <span className="flex-1" />
        <span className="text-[13px] text-ink-muted">
          {order.length === 0
            ? 'Nothing chosen yet'
            : `${String(order.length)} module${order.length === 1 ? '' : 's'}, with what they need`}
        </span>
        <Button disabled={order.length === 0 || apply.isPending || confirm.isPending} onClick={add}>
          {apply.isPending || confirm.isPending
            ? 'Adding'
            : order.length === 0
              ? 'Add modules'
              : `Add ${String(order.length)} module${order.length === 1 ? '' : 's'}`}
        </Button>
      </footer>
    </div>
  );
}
