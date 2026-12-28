import {
  Button,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  Switch,
  useToast,
  Loading,
  RowsSkeleton,
} from '@ew/ui/components';
import { Pin } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';

/** A dashboard as `dashboards.list` names it. */
export interface DashboardSummary {
  readonly id: string;
  readonly name: string;
  readonly shared: boolean;
  readonly blocks: number;
}

/** Where a dashboard opens, from its id (`report:…` for shared ones, `mine:…` for yours). */
export const dashboardPath = (id: string): string => `/d/${id.startsWith('report:') ? id.slice('report:'.length) : id}`;

const NEW = '__new';

/**
 * "Pin to dashboard" on a report block (design "Pin a report chart to a dashboard"): pick one of
 * your dashboards or the workspace's, or start a new one.
 */
export function PinToDashboard({ report, block, title }: { report: string; block: string; title: string }): ReactElement {
  const { id: ws, can } = useWorkspace();
  const [open, setOpen] = useState(false);
  const dashboards = useRead<DashboardSummary[]>('dashboards.list', {}, { enabled: open });
  const mayShare = can('manageViews');
  // People without manageViews can only pin to their own dashboards.
  const choices = (dashboards.data ?? []).filter((d) => !d.shared || mayShare);
  const [choice, setChoice] = useState<string>();
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const pin = useWrite<{ report: string; block: string; to: { id: string } | { name: string; shared: boolean } }, { id: string }>(
    'dashboards.pin',
  );
  const toast = useToast();
  const navigate = useNavigate();
  const picked = choice ?? choices[0]?.id ?? NEW;
  const isNew = picked === NEW;
  const submit = (): void => {
    pin.mutate(
      { report, block, to: isNew ? { name: name.trim(), shared } : { id: picked } },
      {
        onSuccess: (r) => {
          setOpen(false);
          setName('');
          const where = isNew ? name.trim() : (choices.find((d) => d.id === picked)?.name ?? 'the dashboard');
          toast({
            tone: 'settled',
            message: `Pinned to ${where}`,
            action: {
              label: 'Open',
              onClick: () => void navigate(`/w/${ws}${dashboardPath(r.id)}`),
            },
          });
        },
      },
    );
  };
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) pin.reset();
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Pin ${title} to a dashboard`} className="size-7 text-ink-muted print:hidden">
          <Pin aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-80 flex-col gap-0 p-0" aria-label={`Pin ${title}`}>
        <div className="flex flex-col gap-1 px-4 pb-2 pt-4">
          <h3 className="text-[15px] font-semibold text-ink">Pin “{title}”</h3>
          <p className="text-[12.5px] leading-snug text-ink-muted">It stays linked to this report and follows the dashboard’s period.</p>
        </div>
        <RadioGroup aria-label="Dashboard" value={dashboards.isLoading ? '' : picked} onValueChange={setChoice} className="gap-0 px-2 py-1">
          {dashboards.isLoading ? (
            <Loading label="Loading dashboards">
              <RowsSkeleton rows={2} lead="icon" className="px-2 py-1.5 text-sm" />
            </Loading>
          ) : null}
          {choices.map((d) => (
            <Label key={d.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 font-normal hover:bg-sunken/60">
              <RadioGroupItem value={d.id} />
              <span className="flex-1">
                <span className="block font-medium text-ink">{d.name}</span>
                <span className="block text-xs text-ink-muted">
                  {d.shared ? 'Shared' : 'Only you'}, {d.blocks} block{d.blocks === 1 ? '' : 's'}
                </span>
              </span>
            </Label>
          ))}
          <Label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 font-normal hover:bg-sunken/60">
            <RadioGroupItem value={NEW} />
            <span className="flex-1 font-medium text-ink">New dashboard</span>
          </Label>
        </RadioGroup>
        {isNew && !dashboards.isLoading ? (
          <div className="flex flex-col gap-2.5 px-4 pb-2">
            <Input
              aria-label="Dashboard name"
              placeholder="Name, like Sales this month"
              value={name}
              autoFocus
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            {mayShare ? (
              <Label className="flex items-center gap-2.5 font-normal text-ink">
                <Switch checked={shared} onCheckedChange={setShared} />
                Share with the workspace
              </Label>
            ) : null}
          </div>
        ) : null}
        {pin.error ? (
          <div className="px-4 pb-2">
            <ErrorNote error={pin.error} />
          </div>
        ) : null}
        <div className="mt-1.5 flex justify-end gap-2 border-t border-rule px-4 pb-4 pt-2.5">
          <Button
            variant="ghost"
            onClick={() => {
              setOpen(false);
            }}
          >
            Cancel
          </Button>
          <Button disabled={pin.isPending || dashboards.isLoading || (isNew && name.trim() === '')} onClick={submit}>
            <Pin aria-hidden />
            Pin
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
