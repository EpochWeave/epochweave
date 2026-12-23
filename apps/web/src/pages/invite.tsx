import { useMutation } from '@tanstack/react-query';
import { useEffect, type ReactElement } from 'react';
import { Navigate, useLocation, useParams } from 'react-router';
import { useSession } from '../app/session';
import { ErrorNote, Loading } from '../app/ui';

/** /invite/:token: join the workspace as the signed-in person (sign in or up first). */
export function AcceptInvitation(): ReactElement {
  const { token = '' } = useParams();
  const { api, signedIn } = useSession();
  const loc = useLocation();
  const accept = useMutation({ mutationFn: () => api.acceptInvitation(token) as Promise<{ tenantId?: string }> });
  const { mutate, isIdle } = accept;
  useEffect(() => {
    if (signedIn && isIdle) mutate();
  }, [signedIn, isIdle, mutate]);
  if (!signedIn) return <Navigate to={`/sign-in?next=${encodeURIComponent(loc.pathname)}`} replace />;
  if (accept.error)
    return (
      <div className="p-6">
        <ErrorNote error={accept.error} />
      </div>
    );
  if (accept.data) return <Navigate to={accept.data.tenantId !== undefined ? `/w/${accept.data.tenantId}` : '/'} replace />;
  return <Loading label="Joining the workspace" />;
}
