import { Button, Mark } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { Link, isRouteErrorResponse, useParams, useRouteError } from 'react-router';
import { ApiError } from '../api/client';
import { useWorkspace } from './workspace';
import { changesSetup } from './access';

/** An address that leads nowhere: say so, and offer the way back. */
export function NotFound(): ReactElement {
  const { workspaceId } = useParams();
  return (
    <Plain
      title="This page does not exist"
      text="The address may be mistyped, or what it showed was removed or renamed."
      home={workspaceId !== undefined ? `/w/${workspaceId}` : '/'}
    />
  );
}

/** A setup page (Builder, Build with AI) opened by someone whose role does not change setup (ADR 0043). */
export function SetupOnly({ children }: { children: ReactElement }): ReactElement {
  const { workspaceId } = useParams();
  const { can } = useWorkspace();
  if (changesSetup(can)) return children;
  return (
    <Plain
      title="This page is for setting the system up"
      text="Your role uses the system but does not change how it is set up. Ask whoever set it up if something should change."
      home={workspaceId !== undefined ? `/w/${workspaceId}` : '/'}
    />
  );
}

/** A page that failed while drawing: say what happened and offer a reload. */
export function RouteError(): ReactElement {
  const error = useRouteError();
  const { workspaceId } = useParams();
  const home = workspaceId !== undefined ? `/w/${workspaceId}` : '/';
  if (isRouteErrorResponse(error) && error.status === 404)
    return (
      <Plain title="This page does not exist" text="The address may be mistyped, or what it showed was removed or renamed." home={home} />
    );
  return (
    <Plain
      title="This page stopped working"
      text="Something went wrong while showing it. Reloading usually fixes it; nothing you saved is lost."
      home={home}
      reload
    />
  );
}

/** Why a record could not be opened, as said to a person; undefined for any other failure. */
export function goneReason(error: unknown, name: string): Error | undefined {
  const gone =
    error instanceof ApiError && (error.code === 'NOT_FOUND' || (error.code === 'VALIDATION_FAILED' && 'input' in error.details));
  return gone ? new Error(`This ${name} is not here. It was deleted, or your role does not see it.`) : undefined;
}

/** A link to a record that was deleted, never was, or is not for this person. */
export function RecordGone({ object }: { object: string }): ReactElement {
  const { id, meta } = useWorkspace();
  const o = meta.object(object);
  return (
    <Plain
      title={`This ${o?.props.labelSingular.toLowerCase() ?? 'record'} is not here`}
      text="It was deleted, or your role does not see it. Deleted ones can be brought back from Recently deleted, in the list’s menu."
      home={`/w/${id}/o/${object}`}
      label={`Go to ${o?.props.labelPlural.toLowerCase() ?? 'the list'}`}
    />
  );
}

function Plain({
  title,
  text,
  home,
  label = 'Go to the start page',
  reload,
}: {
  title: string;
  text: string;
  home: string;
  label?: string;
  reload?: boolean;
}): ReactElement {
  return (
    <div className="flex min-h-full flex-1 flex-col items-start justify-center gap-4 bg-paper px-8 py-16 sm:px-16">
      <Mark className="size-9" label="" />
      <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      <p className="max-w-[56ch] text-ink-muted">{text}</p>
      <div className="flex gap-2">
        {reload === true ? (
          <Button
            onClick={() => {
              window.location.reload();
            }}
          >
            Reload
          </Button>
        ) : null}
        <Button asChild variant={reload === true ? 'outline' : 'default'}>
          <Link to={home}>{label}</Link>
        </Button>
      </div>
    </div>
  );
}
