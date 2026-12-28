import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote } from '../../shared/ui/page';
import { AuthFrame } from './sign-in';

/**
 * Where a service sends someone back after they sign a connection in (ADR 0038). The state names
 * the workspace; the server checks it belongs to this person and was not used before.
 */
export function OAuthCallback(): ReactElement {
  const { api } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const code = params.get('code');
  const state = params.get('state') ?? '';
  const workspace = state.split('.')[0] ?? '';
  const [error, setError] = useState<unknown>(() =>
    code === null || workspace === ''
      ? new Error(params.get('error_description') ?? params.get('error') ?? 'The sign-in was cancelled or did not finish')
      : undefined,
  );
  const started = useRef(false);
  useEffect(() => {
    if (started.current || code === null || workspace === '') return;
    started.current = true;
    api.command<{ connection: string }>(workspace, 'connections.finishSignIn', { state, code }).then(
      (r) => {
        void navigate(`/w/${workspace}/settings/connections?connected=${encodeURIComponent(r.connection)}`, { replace: true });
      },
      (err: unknown) => {
        setError(err);
      },
    );
  }, [api, navigate, code, state, workspace]);
  return (
    <AuthFrame
      title={error === undefined ? 'Finishing the sign-in' : 'The sign-in did not finish'}
      footer={
        <Link className="text-thread underline" to={workspace !== '' ? `/w/${workspace}/settings/connections` : '/'}>
          Back to connections
        </Link>
      }
    >
      {error !== undefined ? (
        <ErrorNote error={error} />
      ) : (
        <p role="status" className="text-ink-muted">
          One moment.
        </p>
      )}
    </AuthFrame>
  );
}
