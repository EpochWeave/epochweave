import { Button, FormField, Input } from '@ew/ui/components';
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useSession } from '../app/session';
import { Mark } from '../app/mark';
import { ErrorNote } from '../app/ui';

function AuthFrame({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }): ReactElement {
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

export function SignIn(): ReactElement {
  const { api, begin } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async (e: { preventDefault: () => void }): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const s = await api.signIn(email, password);
      begin(s);
      const next = params.get('next');
      void navigate(next?.startsWith('/') === true && !next.startsWith('//') ? next : '/');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthFrame
      title="Sign in"
      footer={
        <>
          New here?{' '}
          <Link className="text-thread underline" to="/sign-up">
            Create a workspace
          </Link>
        </>
      }
    >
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
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button type="submit" disabled={busy}>
          {busy ? 'Signing in' : 'Sign in'}
        </Button>
      </form>
    </AuthFrame>
  );
}

export function SignUp(): ReactElement {
  const { api, begin } = useSession();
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
