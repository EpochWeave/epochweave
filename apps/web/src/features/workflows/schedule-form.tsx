import type { WorkflowTrigger } from '@ew/shared/contracts';
import { FormField, Input, OptionSelect, ToggleGroup, ToggleGroupItem } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { useWorkspace } from '../../shared/workspace/workspace';
import { cronOf, dayName, MINUTES, planOf, scheduleText, WEEK, type Plan } from './domain/schedule';

type Schedule = Extract<WorkflowTrigger, { type: 'schedule' }>;

const START: Readonly<Record<Plan['every'], Plan>> = {
  minutes: { every: 'minutes', minutes: 15 },
  hour: { every: 'hour', minute: 0 },
  day: { every: 'day', at: '08:00' },
  week: { every: 'week', days: [1, 2, 3, 4, 5], at: '08:00' },
  month: { every: 'month', date: 1, at: '08:00' },
};
const OWN = 'own';

/** When a workflow runs, chosen in words; cron for what the words cannot say. */
export function ScheduleForm({ trigger, onChange }: { trigger: Schedule; onChange: (t: Schedule) => void }): ReactElement {
  const { settings } = useWorkspace();
  const read = planOf(trigger.cron);
  const [own, setOwn] = useState(read === undefined);
  const plan = own ? undefined : read;
  const set = (p: Plan): void => {
    onChange({ ...trigger, cron: cronOf(p) });
  };
  return (
    <>
      <FormField label="How often" hint={scheduleText(trigger.cron)}>
        {(p) => (
          <OptionSelect
            {...p}
            value={plan?.every ?? OWN}
            options={[
              { value: 'minutes', label: 'Every few minutes' },
              { value: 'hour', label: 'Every hour' },
              { value: 'day', label: 'Every day' },
              { value: 'week', label: 'On days of the week' },
              { value: 'month', label: 'Once a month' },
              { value: OWN, label: 'Another way (cron)' },
            ]}
            onValueChange={(v) => {
              setOwn(v === OWN);
              if (v === OWN) return;
              // The time of day stays when only the days change.
              const next = START[v as Plan['every']];
              set(plan && 'at' in plan && 'at' in next ? { ...next, at: plan.at } : next);
            }}
          />
        )}
      </FormField>
      {plan?.every === 'minutes' ? (
        <FormField label="Every">
          {(p) => (
            <OptionSelect
              {...p}
              value={String(plan.minutes)}
              options={MINUTES.map((m) => ({ value: String(m), label: m === 1 ? 'Minute' : `${String(m)} minutes` }))}
              onValueChange={(v) => {
                set({ every: 'minutes', minutes: Number(v) });
              }}
            />
          )}
        </FormField>
      ) : null}
      {plan?.every === 'hour' ? (
        <FormField label="Minutes past the hour">
          {(p) => (
            <Input
              {...p}
              type="number"
              min={0}
              max={59}
              className="w-24"
              value={plan.minute}
              onChange={(e) => {
                set({ every: 'hour', minute: Math.min(59, Math.max(0, Math.trunc(Number(e.target.value)) || 0)) });
              }}
            />
          )}
        </FormField>
      ) : null}
      {plan?.every === 'week' ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Days</span>
          <ToggleGroup
            type="multiple"
            aria-label="Days"
            variant="outline"
            size="sm"
            className="flex-wrap justify-start"
            value={plan.days.map(String)}
            onValueChange={(v) => {
              // One day at least: a schedule without a day never runs.
              if (v.length > 0) set({ ...plan, days: v.map(Number) });
            }}
          >
            {WEEK.map((d) => (
              <ToggleGroupItem
                key={d}
                value={String(d)}
                aria-label={dayName(d)}
                className="data-[state=on]:border-thread data-[state=on]:bg-thread-soft data-[state=on]:text-thread"
              >
                {dayName(d).slice(0, 3)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ) : null}
      {plan?.every === 'month' ? (
        <FormField label="Day of the month" hint={plan.date > 28 ? 'Months without this day are left out' : undefined}>
          {(p) => (
            <OptionSelect
              {...p}
              value={String(plan.date)}
              options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
              onValueChange={(v) => {
                set({ ...plan, date: Number(v) });
              }}
            />
          )}
        </FormField>
      ) : null}
      {plan && 'at' in plan ? (
        <FormField label="At" hint={`In ${trigger.timeZone ?? settings.timeZone}`}>
          {(p) => (
            <Input
              {...p}
              type="time"
              className="w-36"
              value={plan.at}
              onChange={(e) => {
                if (e.target.value !== '') set({ ...plan, at: e.target.value });
              }}
            />
          )}
        </FormField>
      ) : null}
      {plan === undefined ? (
        <FormField label="Schedule" hint="Minute, hour, day, month, weekday. 0 8 * * 1-5 is 08:00 on weekdays.">
          {(p) => (
            <Input
              {...p}
              value={trigger.cron}
              className="font-mono"
              onChange={(e) => {
                onChange({ ...trigger, cron: e.target.value });
              }}
            />
          )}
        </FormField>
      ) : null}
      {plan === undefined || trigger.timeZone !== undefined ? (
        <FormField label="Time zone" hint={`Empty: ${settings.timeZone}`}>
          {(p) => (
            <Input
              {...p}
              value={trigger.timeZone ?? ''}
              placeholder={settings.timeZone}
              onChange={(e) => {
                const { timeZone: _z, ...rest } = trigger;
                onChange(e.target.value === '' ? rest : { ...rest, timeZone: e.target.value });
              }}
            />
          )}
        </FormField>
      ) : null}
    </>
  );
}
