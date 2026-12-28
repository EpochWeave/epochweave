import { Button, SimpleDialog } from '@ew/ui/components';
import { Undo2 } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { useBlocker } from 'react-router';
import { describeError } from '../shared/api/client';
import { pluralNames } from '../shared/metadata/layout';
import { useEditMode } from '../shared/workspace/edit-mode';
import { useRead, useWorkspace } from '../shared/workspace/workspace';
import { RenameText } from '../shared/ui/rename-text';

/** How many records a layout reaches, for the edit bar's warning. */
function RecordCount({ objects }: { objects: readonly string[] }): ReactElement | null {
  const first = useRead<{ total: number }>('records.count', { object: objects[0] ?? '' }, { enabled: objects.length > 0 });
  const second = useRead<{ total: number }>('records.count', { object: objects[1] ?? '' }, { enabled: objects.length > 1 });
  if (first.data === undefined) return null;
  const n = first.data.total + (objects.length > 1 ? (second.data?.total ?? 0) : 0);
  return (
    <>
      {' '}
      ({n.toLocaleString()} {n === 1 ? 'record' : 'records'}
      {objects.length > 2 ? ' and more' : ''})
    </>
  );
}

/**
 * The bar across the top in edit mode: what is being edited, that saving changes it for every
 * record (and everyone), and Undo, Cancel and Save. Leaving with unsaved changes asks first.
 */
export function EditBar(): ReactElement | null {
  const { meta } = useWorkspace();
  const edit = useEditMode();
  const [confirm, setConfirm] = useState(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => edit.dirty && currentLocation.pathname !== nextLocation.pathname);
  if (!edit.target) return null;
  const t = edit.target;
  const users = t.kind === 'layout' ? t.layout.usedBy.map((k) => meta.object(k)).filter((o) => o !== undefined) : [];
  return (
    <>
      <div
        role="region"
        aria-label="Edit mode"
        className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-night px-4 py-2 text-night-ink print:hidden"
      >
        <span className="flex items-center gap-2 font-semibold text-white">
          <span aria-hidden className="size-2 rounded-full bg-night-accent ring-3 ring-night-accent/25" />
          {t.kind === 'layout'
            ? 'Editing layout'
            : t.kind === 'report'
              ? 'Editing report'
              : t.kind === 'dashboard'
                ? 'Editing dashboard'
                : 'Editing the sidebar'}
        </span>
        {t.kind === 'layout' ? (
          <>
            <span className="text-night-ink/80">Changes apply to every record that uses</span>
            <span className="inline-flex h-[30px] items-center gap-1 rounded-lg border border-white/15 bg-night-raised pr-2.5 text-white">
              <RenameText
                value={edit.name ?? t.layout.name}
                label="the layout"
                className="font-normal text-white hover:bg-transparent"
                onRename={edit.rename}
              />
              <span className="text-night-muted">
                · {pluralNames(users)}
                <RecordCount objects={t.layout.usedBy} />
              </span>
            </span>
          </>
        ) : t.kind === 'report' ? (
          <span className="text-night-ink/80">
            Everyone who opens {edit.reportDraft?.name ?? t.props.name} sees your changes once saved
          </span>
        ) : t.kind === 'dashboard' ? (
          <span className="text-night-ink/80">
            {t.shared
              ? `Everyone who opens ${edit.reportDraft?.name ?? t.props.name} sees your changes once saved. Drag blocks to move them.`
              : 'Only you see this dashboard. Drag blocks to move them.'}
          </span>
        ) : (
          <span className="text-night-ink/80">Saving changes the sidebar for everyone in the workspace.</span>
        )}
        <span className="flex-1" />
        {edit.error !== undefined ? (
          <span
            role="alert"
            className="max-w-md truncate rounded-md bg-refused-soft px-2 py-1 text-refused"
            title={describeError(edit.error)}
          >
            {describeError(edit.error)}
          </span>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="h-[30px] rounded-lg font-normal text-night-ink/80 hover:bg-night-raised hover:text-white"
          disabled={!edit.canUndo}
          onClick={edit.undo}
        >
          <Undo2 aria-hidden />
          Undo
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-[30px] rounded-lg border-white/15 bg-transparent px-3 font-normal text-white hover:bg-night-raised hover:text-white"
          onClick={() => {
            if (edit.dirty) setConfirm(true);
            else edit.cancel();
          }}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-[30px] rounded-lg bg-night-accent px-3.5 font-semibold text-night-accent-ink hover:bg-night-accent/90"
          disabled={edit.saving || !edit.dirty}
          onClick={() => void edit.save()}
        >
          {edit.saving
            ? 'Saving'
            : t.kind === 'layout'
              ? 'Save layout'
              : t.kind === 'report'
                ? 'Save report'
                : t.kind === 'dashboard'
                  ? 'Save dashboard'
                  : 'Save sidebar'}
        </Button>
      </div>
      <SimpleDialog
        open={confirm || blocker.state === 'blocked'}
        onOpenChange={(v) => {
          if (!v) {
            setConfirm(false);
            if (blocker.state === 'blocked') blocker.reset();
          }
        }}
        title="Drop your changes?"
        description={`You changed the ${t.kind === 'navigation' ? 'sidebar' : t.kind} and have not saved. Leaving drops those changes.`}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setConfirm(false);
                if (blocker.state === 'blocked') blocker.reset();
              }}
            >
              Keep editing
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirm(false);
                edit.cancel();
                if (blocker.state === 'blocked') blocker.proceed();
              }}
            >
              Drop changes
            </Button>
          </>
        }
      >
        {null}
      </SimpleDialog>
    </>
  );
}
