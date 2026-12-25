import { Button, FormField, Input } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useState, type SyntheticEvent, type ReactElement, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useApi } from '../session';
import { ErrorNote, Loading } from '../ui';

function Frame({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <main className="flex min-h-svh items-center justify-center bg-ground p-6">
      <div className="flex w-full max-w-[380px] flex-col gap-5">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-ink-muted">EpochWeave console</p>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        </div>
        {children}
        <p className="text-xs text-ink-muted">For EpochWeave staff. Every action here is recorded.</p>
      </div>
    </main>
  );
}

/** A 6-digit code from an authenticator app. */
function CodeField({ value, onValue, ...p }: { value: string; onValue: (v: string) => void } & Record<string, unknown>): ReactElement {
  return (
    <Input
      {...p}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      className="w-36 tabular-nums tracking-widest"
      value={value}
      onChange={(e) => {
        onValue(e.target.value.replace(/\D/g, ''));
      }}
    />
  );
}

/** Sign in: email and password, then the code from the authenticator app. */
export function SignIn(): ReactElement {
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | undefined>(undefined);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const next = params.get('next') ?? '/';
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/';

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const step =
      challenge === undefined
        ? api.signIn(email, password).then((r) => {
            setChallenge(r.challenge);
          })
        : api.verify(challenge, code).then(async () => {
            await qc.invalidateQueries({ queryKey: ['me'] });
            void navigate(safeNext, { replace: true });
          });
    step
      .catch((x: unknown) => {
        setError(x);
        if (challenge !== undefined) setCode('');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Frame title={challenge === undefined ? 'Sign in' : 'Enter your code'}>
      <form className="flex flex-col gap-4" onSubmit={submit}>
        {challenge === undefined ? (
          <>
            <FormField label="Email">
              {(p) => (
                <Input
                  {...p}
                  type="email"
                  autoComplete="username"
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
          </>
        ) : (
          <FormField label="Code from your authenticator app">{(p) => <CodeField {...p} value={code} onValue={setCode} />}</FormField>
        )}
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button type="submit" disabled={busy || (challenge === undefined ? email === '' || password === '' : code.length !== 6)}>
          {challenge === undefined ? 'Continue' : 'Sign in'}
        </Button>
      </form>
    </Frame>
  );
}

/**
 * An invite link (the token is in the fragment, never sent as an address): set a password and add
 * the console to an authenticator app. Two-factor is required for staff.
 */
export function Invite(): ReactElement {
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [token] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    // Keep the token out of history and screenshots once read.
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const details = useQuery({ queryKey: ['invite', token], queryFn: () => api.inviteDetails(token), enabled: token !== '', retry: false });
  const [qr, setQr] = useState<string | undefined>(undefined);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const uri = details.data?.uri;
  useEffect(() => {
    if (uri === undefined) return;
    void QRCode.toDataURL(uri, { margin: 1, width: 192, errorCorrectionLevel: 'M' }).then(setQr);
  }, [uri]);

  if (token === '') return <Frame title="This link is incomplete">Open the whole link you were sent, or ask an owner for a new one.</Frame>;
  if (details.isLoading) return <Loading label="Opening the invite" />;
  if (details.error)
    return (
      <Frame title="This link cannot be used">
        <ErrorNote error={details.error} />
      </Frame>
    );
  const d = details.data;
  if (!d) return <Loading />;
  const mismatch = again !== '' && again !== password;
  return (
    <Frame title={`Welcome, ${d.name}`}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError(undefined);
          api
            .acceptInvite(token, password, code)
            .then(async () => {
              await qc.invalidateQueries({ queryKey: ['me'] });
              void navigate('/', { replace: true });
            })
            .catch((x: unknown) => {
              setError(x);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <p className="text-sm text-ink-muted">
          Signing in as <span className="text-ink">{d.email}</span>.
        </p>
        <FormField label="Password" hint="At least 12 characters. A phrase of a few words works well.">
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
        <FormField label="Password again" {...(mismatch ? { error: 'The two passwords differ' } : {})}>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(e) => {
                setAgain(e.target.value);
              }}
            />
          )}
        </FormField>
        <div className="flex flex-col gap-2 rounded-xl border border-hairline bg-surface p-4">
          <p className="text-sm font-medium text-ink">Add the console to your authenticator app</p>
          <p className="text-[13px] text-ink-muted">Scan the code, or type the key, then enter the 6-digit code it shows.</p>
          {qr !== undefined ? <img src={qr} alt="QR code for your authenticator app" className="size-[184px] self-start" /> : null}
          <code className="break-all text-[13px] text-ink">{d.secret}</code>
        </div>
        <FormField label="Code from your authenticator app">{(p) => <CodeField {...p} value={code} onValue={setCode} />}</FormField>
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button type="submit" disabled={busy || password.length < 12 || password !== again || code.length !== 6}>
          Set password and sign in
        </Button>
      </form>
    </Frame>
  );
}
