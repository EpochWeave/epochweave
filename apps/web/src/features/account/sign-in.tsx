import { Button, FormField, Input, Separator, Mark } from '@ew/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { ApiClient } from '../../shared/api/client';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote } from '../../shared/ui/page';

/** The frame of the sign-in pages: a centred card with a title and a footer link. */
export function AuthFrame({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }): ReactElement {
  return (
    <main className="grid min-h-dvh bg-paper lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {/* The brand side: the same night as the app's rail, so signing in feels like the app. */}
      <aside className="hidden flex-col justify-between bg-night p-10 text-night-ink lg:flex">
        <p className="flex items-center gap-3 text-lg font-semibold text-white">
          <Mark className="size-9" label="" />
          EpochWeave
        </p>
        <div className="max-w-md">
          <p className="text-3xl font-semibold leading-tight tracking-tight text-white">
            Records, stages and workflows, arranged the way your business works.
          </p>
          <p className="mt-4 text-night-muted">Describe your business or build it yourself. Every change is checked before it goes live.</p>
        </div>
      </aside>
      <div className="flex flex-col items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <p className="mb-8 flex items-center gap-2.5 text-md font-semibold text-ink lg:hidden">
            <Mark className="size-7" label="" />
            EpochWeave
          </p>
          <h1 className="mb-6 text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          {children}
          <p className="mt-6 text-ink-muted">{footer}</p>
        </div>
      </div>
    </main>
  );
}

/** Where to go after signing in: a path inside the app, never another site. */
function safeNext(next: string | null | undefined): string {
  return next?.startsWith('/') === true && !next.startsWith('//') ? next : '/';
}

/** "Continue with ..." for each sign-on provider the operator set up; nothing when there are none. */
function SsoButtons({ api, next }: { api: ApiClient; next: string }): ReactElement | null {
  const providers = useQuery({ queryKey: ['sso-providers'], queryFn: () => api.ssoProviders(), retry: false });
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState<string>();
  const list = providers.data ?? [];
  if (list.length === 0) return null;
  const go = async (id: string): Promise<void> => {
    setBusy(id);
    setError(undefined);
    try {
      const { url } = await api.ssoStart(id, next === '/' ? undefined : next);
      window.location.assign(url);
    } catch (err) {
      setError(err);
      setBusy(undefined);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      {list.map((p) => (
        <Button key={p.id} type="button" variant="outline" disabled={busy !== undefined} onClick={() => void go(p.id)}>
          {busy === p.id ? `Opening ${p.name}` : `Continue with ${p.name}`}
        </Button>
      ))}
      {error !== undefined ? <ErrorNote error={error} /> : null}
      <div className="flex items-center gap-3 text-[13px] text-ink-muted">
        <Separator className="flex-1" />
        or
        <Separator className="flex-1" />
      </div>
    </div>
  );
}

export function SignIn(): ReactElement {
  const { api, begin } = useSession();
  // With public sign-up off, newcomers join only from an invitation link.
  const signUpOpen = useQuery({ queryKey: ['sign-up-open'], queryFn: () => api.signUpOpen(), retry: false });
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const run = async (e: { preventDefault: () => void }, step: () => Promise<void>): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await step();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: { preventDefault: () => void }) =>
    run(e, async () => {
      const r = await api.signIn(email, password);
      if ('challenge' in r) {
        setChallenge(r.challenge);
        return;
      }
      begin(r);
      void navigate(next);
    });
  const submitCode = (e: { preventDefault: () => void }) =>
    run(e, async () => {
      const r = await api.signInMfa(challenge ?? '', code.trim());
      begin(r);
      void navigate(next);
    });

  if (challenge !== undefined)
    return (
      <AuthFrame
        title="Enter your code"
        footer={
          <button
            type="button"
            className="text-thread underline"
            onClick={() => {
              setChallenge(undefined);
              setCode('');
              setError(undefined);
            }}
          >
            Sign in again
          </button>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => void submitCode(e)}>
          <FormField label="Code" hint="The 6 digits in your authenticator app, or one of your recovery codes.">
            {(p) => (
              <Input
                {...p}
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                }}
              />
            )}
          </FormField>
          {error !== undefined ? <ErrorNote error={error} /> : null}
          <Button type="submit" disabled={busy || code.trim().length < 6}>
            {busy ? 'Checking' : 'Continue'}
          </Button>
        </form>
      </AuthFrame>
    );

  return (
    <AuthFrame
      title="Sign in"
      footer={
        signUpOpen.data === false ? (
          'New here? Open the invitation link you were sent.'
        ) : (
          <>
            New here?{' '}
            <Link className="text-thread underline" to="/sign-up">
              Create a workspace
            </Link>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {params.get('reset') === '1' ? (
          <p role="status" className="rounded-lg bg-settled-soft px-3 py-2 text-[13.5px] text-ink">
            Your new password is saved. Sign in with it.
          </p>
        ) : null}
        <SsoButtons api={api} next={next} />
        <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
          <FormField label="Email">
            {(p) => (
              <Input
                {...p}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField label="Password">
            {(p) => (
              <Input
                {...p}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                }}
              />
            )}
          </FormField>
          <Link className="-mt-1 self-end text-[13px] text-ink-muted underline hover:text-ink" to="/forgot-password">
            Forgot your password?
          </Link>
          {error !== undefined ? <ErrorNote error={error} /> : null}
          <Button type="submit" disabled={busy}>
            {busy ? 'Signing in' : 'Sign in'}
          </Button>
        </form>
      </div>
    </AuthFrame>
  );
}

/** Ask for a reset link. The answer is the same whether or not the email has an account. */
export function ForgotPassword(): ReactElement {
  const { api } = useSession();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async (e: { preventDefault: () => void }): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api.requestPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const back = (
    <Link className="text-thread underline" to="/sign-in">
      Back to sign in
    </Link>
  );
  if (sent)
    return (
      <AuthFrame title="Check your email" footer={back}>
        <p className="text-ink-muted">
          If {email} has an account, a link to choose a new password is on its way. It works once, for an hour.
        </p>
      </AuthFrame>
    );
  return (
    <AuthFrame title="Reset your password" footer={back}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        <FormField label="Email" hint="We send a link to choose a new password.">
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
            />
          )}
        </FormField>
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button type="submit" disabled={busy || email.trim() === ''}>
          {busy ? 'Sending' : 'Send the link'}
        </Button>
      </form>
    </AuthFrame>
  );
}

/** The emailed link lands here; the token is in the fragment, so it never reaches a server log. */
export function ResetPassword(): ReactElement {
  const { api } = useSession();
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    // Take the token out of the address bar and history once it is read.
    if (window.location.hash !== '') window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const submit = async (e: { preventDefault: () => void }): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api.resetPassword(token, password);
      void navigate('/sign-in?reset=1', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const footer = (
    <Link className="text-thread underline" to="/forgot-password">
      Ask for a new link
    </Link>
  );
  if (token === '')
    return (
      <AuthFrame title="This link is incomplete" footer={footer}>
        <p className="text-ink-muted">Open the link from the email again, or ask for a new one.</p>
      </AuthFrame>
    );
  return (
    <AuthFrame title="Choose a new password" footer={footer}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        <FormField label="New password" hint="At least 12 characters. You will be signed out everywhere else.">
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
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving' : 'Save the password'}
        </Button>
      </form>
    </AuthFrame>
  );
}

/** A sign-on provider sends people back here with a code; the API checks it and signs them in. */
export function SsoReturn(): ReactElement {
  const { api, begin } = useSession();
  const navigate = useNavigate();
  const { provider = '' } = useParams();
  const [params] = useSearchParams();
  const code = params.get('code');
  const state = params.get('state');
  const [error, setError] = useState<unknown>(() =>
    code === null || state === null
      ? new Error(params.get('error_description') ?? 'The sign-on was cancelled or did not finish')
      : undefined,
  );
  const started = useRef(false);
  useEffect(() => {
    if (started.current || code === null || state === null) return;
    started.current = true;
    api.ssoComplete(provider, code, state).then(
      (r) => {
        begin(r);
        void navigate(safeNext(r.returnTo), { replace: true });
      },
      (err: unknown) => {
        setError(err);
      },
    );
  }, [api, begin, navigate, code, state, provider]);
  return (
    <AuthFrame
      title={error === undefined ? 'Signing you in' : 'Sign-on did not finish'}
      footer={
        <Link className="text-thread underline" to="/sign-in">
          Back to sign in
        </Link>
      }
    >
      {error !== undefined ? <ErrorNote error={error} /> : <p className="text-ink-muted">One moment.</p>}
    </AuthFrame>
  );
}

export function SignUp(): ReactElement {
  const { api, begin } = useSession();
  const open = useQuery({ queryKey: ['sign-up-open'], queryFn: () => api.signUpOpen(), retry: false });
  const navigate = useNavigate();
  const [form, setForm] = useState({ displayName: '', email: '', password: '', workspaceName: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [k]: e.target.value });
  };
  const submit = async (e: { preventDefault: () => void }): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const s = await api.signUp(form);
      begin(s);
      void navigate(s.workspaceId !== undefined ? `/w/${s.workspaceId}` : '/');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  if (open.data === false)
    return (
      <AuthFrame
        title="Sign-up is by invitation"
        footer={
          <>
            Have an account?{' '}
            <Link className="text-thread underline" to="/sign-in">
              Sign in
            </Link>
          </>
        }
      >
        <p className="text-ink-muted">New workspaces are not open to everyone. If you were invited, open the link in your invitation.</p>
      </AuthFrame>
    );
  return (
    <AuthFrame
      title="Create a workspace"
      footer={
        <>
          Have an account?{' '}
          <Link className="text-thread underline" to="/sign-in">
            Sign in
          </Link>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        <FormField label="Your name">
          {(p) => <Input {...p} autoComplete="name" value={form.displayName} onChange={set('displayName')} />}
        </FormField>
        <FormField label="Email">
          {(p) => <Input {...p} type="email" autoComplete="email" value={form.email} onChange={set('email')} />}
        </FormField>
        <FormField label="Password" hint="At least 12 characters. A phrase you remember works well.">
          {(p) => <Input {...p} type="password" autoComplete="new-password" value={form.password} onChange={set('password')} />}
        </FormField>
        <FormField label="Workspace name" hint="Usually your organization. You can change it later.">
          {(p) => <Input {...p} value={form.workspaceName} onChange={set('workspaceName')} />}
        </FormField>
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating' : 'Create workspace'}
        </Button>
      </form>
    </AuthFrame>
  );
}
