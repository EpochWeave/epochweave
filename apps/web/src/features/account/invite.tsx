import { Button, FormField, Input, Loading, FormSkeleton, TextSkeleton, BoxSkeleton } from '@ew/ui/components';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactElement } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote } from '../../shared/ui/page';
import { AuthFrame } from './sign-in';

/**
 * /invite/:token. Signed in: join the workspace as that person. Not signed in: say which workspace
 * invited which address, and let them set a name and password to join (no workspace of their own,
 * and it works with public sign-up off), or sign in if they already have an account.
 */
export function AcceptInvitation(): ReactElement {
  const { token = '' } = useParams();
  const { signedIn } = useSession();
  // Joining with a new login signs in on this page; that person has joined already.
  const [wasSignedIn] = useState(signedIn);
  return wasSignedIn ? <AcceptAsSignedIn token={token} /> : <JoinWithNewLogin token={token} />;
}

function AcceptAsSignedIn({ token }: { token: string }): ReactElement {
  const { api } = useSession();
  const accept = useMutation({ mutationFn: () => api.acceptInvitation(token) as Promise<{ tenantId?: string }> });
  const { mutate, isIdle } = accept;
  useEffect(() => {
    if (isIdle) mutate();
  }, [isIdle, mutate]);
  if (accept.error)
    return (
      <AuthFrame
        title="This invitation cannot be used"
        footer={
          <Link className="text-thread underline" to="/">
            Go to your workspace
          </Link>
        }
      >
        <ErrorNote error={accept.error} />
      </AuthFrame>
    );
  if (accept.data) return <Navigate to={accept.data.tenantId !== undefined ? `/w/${accept.data.tenantId}` : '/'} replace />;
  return (
    <AuthFrame title="Joining the workspace" footer={null}>
      <Loading>
        <FormSkeleton fields={1} />
      </Loading>
    </AuthFrame>
  );
}

function JoinWithNewLogin({ token }: { token: string }): ReactElement {
  const { api, begin } = useSession();
  const navigate = useNavigate();
  const loc = useLocation();
  const invitation = useQuery({ queryKey: ['invitation', token], queryFn: () => api.previewInvitation(token), retry: false });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const join = useMutation({
    mutationFn: () => api.joinByInvitation({ token, displayName: name, password }),
    onSuccess: (s) => {
      begin(s);
      void navigate(s.workspaceId !== undefined ? `/w/${s.workspaceId}` : '/', { replace: true });
    },
  });
  const signIn = `/sign-in?next=${encodeURIComponent(loc.pathname)}`;
  const footer = (
    <>
      Already have an account?{' '}
      <Link className="text-thread underline" to={signIn}>
        Sign in to join
      </Link>
    </>
  );
  if (invitation.isLoading)
    return (
      <AuthFrame title="Opening the invitation" footer={footer}>
        <Loading className="flex flex-col gap-4">
          <TextSkeleton className="w-full" />
          <FormSkeleton fields={2} />
          <BoxSkeleton className="h-8 w-full rounded-lg opacity-60" />
        </Loading>
      </AuthFrame>
    );
  if (invitation.error || !invitation.data)
    return (
      <AuthFrame title="This invitation cannot be used" footer={footer}>
        <p className="text-ink-muted">It may have been used already or expired. Ask the person who invited you for a new link.</p>
      </AuthFrame>
    );
  const inv = invitation.data;
  return (
    <AuthFrame title={`Join ${inv.workspaceName}`} footer={footer}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          join.mutate();
        }}
      >
        <p className="text-ink-muted">
          You were invited as <span className="font-medium text-ink">{inv.email}</span>. Choose your name and a password to sign in with.
        </p>
        <FormField label="Your name">
          {(p) => (
            <Input
              {...p}
              autoComplete="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="Password" hint="At least 12 characters. A phrase you remember works well.">
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
              }}
            />
          )}
        </FormField>
        {join.error ? <ErrorNote error={join.error} /> : null}
        <Button type="submit" disabled={join.isPending || name.trim() === '' || password === ''}>
          {join.isPending ? 'Joining' : `Join ${inv.workspaceName}`}
        </Button>
      </form>
    </AuthFrame>
  );
}
