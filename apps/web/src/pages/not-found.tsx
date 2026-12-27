import { Button } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { Link, isRouteErrorResponse, useParams, useRouteError } from 'react-router';
import { Mark } from '../app/mark';
import { useWorkspace } from '../app/workspace';
import { changesSetup } from '../domain/setup';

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

function Plain({ title, text, home, reload }: { title: string; text: string; home: string; reload?: boolean }): ReactElement {
  return (
    <main className="flex min-h-full flex-1 flex-col items-start justify-center gap-4 bg-paper px-8 py-16 sm:px-16">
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
          <Link to={home}>Go to the start page</Link>
        </Button>
      </div>
    </main>
  );
}
