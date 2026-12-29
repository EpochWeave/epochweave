import { Button, Input, SimpleDialog, useToast } from '@ew/ui/components';
import { Copy, ExternalLink, Globe } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { ago } from '../../shared/format/dates';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';

/** A page anybody may open, as publicPages.list returns it. */
export interface PublicPageRow {
  readonly screen: string;
  readonly name: string;
  readonly url: string;
  readonly publishedAt: string;
  readonly publishedBy: string | null;
  readonly received: number;
  readonly changed: boolean;
}

/** Whether a form or an interface screen is open to anybody, and the way to open or close it. */
export function PublicPageButton({ screen, name, className }: { screen: string; name: string; className?: string }): ReactElement | null {
  const { can } = useWorkspace();
  const may = can('manageMetadata');
  const pages = useRead<readonly PublicPageRow[]>('publicPages.list', {}, { enabled: may });
  const [open, setOpen] = useState(false);
  if (!may) return null;
  const page = pages.data?.find((p) => p.screen === screen);
  return (
    <>
      <Button
        variant="ghost"
        className={className}
        disabled={pages.isPending}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Globe aria-hidden />
        {page ? (page.changed ? 'Public, with changes to publish' : 'Public') : 'Make public'}
      </Button>
      {open ? (
        <PublishDialog
          screen={screen}
          name={name}
          page={page}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

export function PublishDialog({
  screen,
  name,
  page,
  onClose,
}: {
  screen: string;
  name: string;
  page: PublicPageRow | undefined;
  onClose: () => void;
}): ReactElement {
  const toast = useToast();
  const publish = useWrite<{ screen: string }, { url: string }>('publicPages.publish');
  const close = useWrite<{ screen: string }>('publicPages.close');
  const [closing, setClosing] = useState(false);
  const copy = (url: string): void => {
    void navigator.clipboard.writeText(url).then(() => {
      toast({ tone: 'settled', message: 'Address copied' });
    });
  };
  const goPublic = (): void => {
    publish.mutate(
      { screen },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: page ? 'The public page now shows your changes' : `${name} is public` });
        },
      },
    );
  };
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={page ? `${name} is public` : `Make ${name} public?`}
      description={
        page
          ? 'Anybody with this address can open it without signing in.'
          : 'Anybody with the address can open it without signing in. They see what the page shows and can send what it asks for, nothing else. Changes you save later stay inside until you publish them.'
      }
      actions={
        page ? (
          <>
            <Button
              variant={closing ? 'destructive' : 'outline'}
              disabled={close.isPending}
              onClick={() => {
                if (closing) close.mutate({ screen }, { onSuccess: onClose });
                else setClosing(true);
              }}
            >
              {closing ? 'Close it for good' : 'Close page'}
            </Button>
            {page.changed ? (
              <Button disabled={publish.isPending} onClick={goPublic}>
                Publish changes
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={publish.isPending} onClick={goPublic}>
              Make public
            </Button>
          </>
        )
      }
    >
      {page ? (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <Input
              readOnly
              aria-label="Address of the page"
              value={page.url}
              onFocus={(e) => {
                e.target.select();
              }}
            />
            <Button
              variant="outline"
              onClick={() => {
                copy(page.url);
              }}
            >
              <Copy aria-hidden />
              Copy
            </Button>
            <Button asChild variant="outline" size="icon">
              <a href={page.url} target="_blank" rel="noreferrer" aria-label="Open the page">
                <ExternalLink aria-hidden />
              </a>
            </Button>
          </div>
          <p className="text-sm text-ink-muted">
            Published {ago(page.publishedAt)}
            {page.publishedBy !== null ? ` by ${page.publishedBy}` : ''}. {received(page.received)}.
            {page.changed ? ' You changed the screen since; visitors still get the published one.' : ''}
          </p>
          {closing ? <p className="text-sm text-ink">Its address stops working and cannot be used again.</p> : null}
        </div>
      ) : null}
      {publish.error ? <ErrorNote error={publish.error} /> : null}
      {close.error ? <ErrorNote error={close.error} /> : null}
    </SimpleDialog>
  );
}

export const received = (n: number): string =>
  n === 0 ? 'Nothing sent from it yet' : `Sent from ${n === 1 ? 'once' : `${n.toLocaleString()} times`}`;
