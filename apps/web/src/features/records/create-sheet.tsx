import {
  Button,
  Checkbox,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  useToast,
} from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { describeError } from '../../shared/api/client';
import type { RecordJson } from '../../shared/format/values';
import { flowStates } from '../../shared/metadata/metadata';
import { useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { RecordFields, useRecordForm } from './record-form';

/** Drawers fill the height of the window from the right, like every Sheet. */
export const DRAWER = 'gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[520px]';

/** A new record in a drawer: needed fields first; "Create another" keeps the drawer open. */
export function CreateSheet({
  object,
  initial,
  onClose,
  onCreated,
}: {
  object: string;
  initial: Record<string, unknown>;
  onClose: () => void;
  onCreated: (r: RecordJson) => void;
}): ReactElement {
  const { meta } = useWorkspace();
  const o = meta.object(object);
  const all = meta.formFields(object);
  const fields = [...all.filter((f) => f.props.required === true), ...all.filter((f) => f.props.required !== true)];
  const form = useRecordForm(fields, undefined, initial);
  const create = useWrite<{ object: string; values: Record<string, unknown>; id: string }, RecordJson>('records.create');
  const toast = useToast();
  const [another, setAnother] = useState(false);
  // An id chosen here makes a retried save safe: the same id never creates twice.
  const [id, setId] = useState(() => crypto.randomUUID());
  const label = o?.props.labelSingular ?? 'Record';
  const flow = meta.flows(object)[0];
  const first = flow !== undefined ? flowStates(flow)[0]?.label : undefined;
  const save = (): void => {
    const values = form.collect();
    if (!values) return;
    create.mutate(
      { object, values, id },
      {
        onSuccess: (r) => {
          toast({ tone: 'settled', message: `${label} created` });
          if (another) {
            form.reset();
            setId(crypto.randomUUID());
          } else onCreated(r);
        },
      },
    );
  };
  return (
    <Sheet
      open
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <SheetContent side="right" className={DRAWER}>
        <SheetHeader className="gap-1 border-b border-hairline px-6 pb-4 pt-5">
          <SheetTitle className="text-lg font-semibold tracking-tight">New {label.toLowerCase()}</SheetTitle>
          <SheetDescription>
            {first !== undefined ? `It starts as ${first}. ` : ''}
            {fields.some((f) => f.props.required === true) ? 'Fields marked * are needed.' : ''}
          </SheetDescription>
        </SheetHeader>
        <form
          id="create-record"
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-[22px]"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <RecordFields fields={fields} form={form} />
          <button type="submit" hidden aria-hidden tabIndex={-1} />
          {create.error ? (
            <p role="alert" className="rounded-lg bg-refused-soft px-3 py-2 text-sm text-refused">
              {describeError(create.error)}
            </p>
          ) : null}
        </form>
        <SheetFooter className="flex-row items-center gap-2 border-t border-hairline px-6 py-3.5">
          <label className="mr-auto flex items-center gap-2 text-sm text-ink-muted">
            <Checkbox
              checked={another}
              onCheckedChange={(v) => {
                setAnother(v === true);
              }}
            />
            Create another
          </label>
          <SheetClose asChild>
            <Button variant="outline" className="h-9 rounded-[9px] px-3.5">
              Cancel
            </Button>
          </SheetClose>
          <Button type="button" className="h-9 rounded-[9px] px-4 font-semibold" onClick={save} disabled={create.isPending}>
            {create.isPending ? 'Creating' : `Create ${label.toLowerCase()}`}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
