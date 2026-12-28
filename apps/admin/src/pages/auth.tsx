import { Button, FormField, Input, Mark, Loading, FormSkeleton, BoxSkeleton, TextSkeleton } from '@ew/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CodeBoxes, ErrorNote } from '../kit';
import { useApi } from '../session';

/** The console's door: what it is on the left, the form on the right. */
function Frame({ children }: { children: ReactNode }): ReactElement {
  return (
    <main className="flex min-h-dvh flex-wrap bg-ground text-ink">
      <div className="flex min-h-[320px] flex-[1_1_420px] flex-col justify-between bg-night px-12 py-10 text-night-ink">
        <div className="flex items-center gap-3">
          <Mark className="size-[34px]" />
          <span className="text-[17px] font-semibold">EpochWeave</span>
          <span className="rounded-md bg-brand/15 px-2 py-0.5 text-[12.5px] font-semibold text-brand">Staff console</span>
        </div>
        <div className="flex max-w-[420px] flex-col gap-3.5">
          <p className="text-[30px] font-semibold leading-tight tracking-tight text-white">
            Where we look after the workspaces people run their business in.
          </p>
          <p className="leading-relaxed text-night-muted">
            We see facts, never records. A look inside a workspace needs its owner's yes, and everything we do here is written to a log
            nobody can change.
          </p>
        </div>
        <span className="text-[12.5px] text-night-muted">Not staff? Sign in to the EpochWeave app instead.</span>
      </div>
      <div className="flex flex-[1_1_480px] items-center justify-center px-6 py-10">
        <div className="flex w-[380px] max-w-full flex-col gap-4 rounded-sheet bg-paper p-7 shadow-sheet">{children}</div>
      </div>
    </main>
  );
}

function Heading({ title, sub }: { title: string; sub?: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-[22px] font-semibold tracking-tight text-ink">{title}</h1>
      {sub !== undefined ? <p className="text-ink-muted">{sub}</p> : null}
    </div>
  );
}

function Steps({ at }: { at: 1 | 2 }): ReactElement {
  return (
    <ol aria-label={`Step ${String(at)} of 2`} className="flex gap-1.5">
      <li className={at === 1 ? 'h-1 flex-1 rounded-sm bg-brand' : 'h-1 flex-1 rounded-sm bg-ink'} />
      <li className={at === 2 ? 'h-1 flex-1 rounded-sm bg-brand' : 'h-1 flex-1 rounded-sm bg-rule'} />
    </ol>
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
  const submit = () => {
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
    <Frame>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {challenge === undefined ? (
          <>
            <Heading title="Sign in" sub="With your EpochWeave staff account." />
            <Steps at={1} />
            <FormField label="Email">
              {(p) => (
                <Input
                  {...p}
                  type="email"
                  autoComplete="username"
                  className="h-10 rounded-[9px]"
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
                  className="h-10 rounded-[9px]"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                  }}
                />
              )}
            </FormField>
          </>
        ) : (
          <>
            <Heading
              title="Enter your code"
              sub={
                <>
                  Signing in as {email}.{' '}
                  <button
                    type="button"
                    className="font-medium text-thread-ink hover:underline"
                    onClick={() => {
                      setChallenge(undefined);
                      setCode('');
                    }}
                  >
                    Not you?
                  </button>
                </>
              }
            />
            <Steps at={2} />
            <CodeBoxes value={code} onChange={setCode} large />
          </>
        )}
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button
          type="submit"
          className="h-10 rounded-[9px] font-semibold"
          disabled={busy || (challenge === undefined ? email === '' || password === '' : code.length !== 6)}
        >
          {challenge === undefined ? 'Continue' : 'Sign in'}
        </Button>
        <p className="text-[12.5px] leading-relaxed text-ink-muted">
          Lost your phone? Ask an owner to reset your two-factor; you get a new link to set it up again.
        </p>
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
  if (token === '')
    return (
      <Frame>
        <Heading title="This link is incomplete" sub="Open the whole link you were sent, or ask an owner for a new one." />
      </Frame>
    );
  if (details.isLoading)
    return (
      <Frame>
        <Loading label="Opening the invite" className="flex flex-col gap-4">
          <div className="text-2xl">
            <TextSkeleton className="w-56" />
          </div>
          <FormSkeleton fields={2} />
          <BoxSkeleton className="h-[270px] w-full rounded-[10px] opacity-60" />
        </Loading>
      </Frame>
    );
  if (details.error || !details.data)
    return (
      <Frame>
        <Heading title="This link cannot be used" />
        <ErrorNote error={details.error} />
      </Frame>
    );
  const d = details.data;
  const mismatch = again !== '' && again !== password;
  return (
    <Frame>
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
        <Heading title={`Welcome, ${d.name}`} sub={<>Signing in as {d.email}.</>} />
        <FormField label="Password" hint="At least 12 characters. A phrase of a few words works well.">
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              className="h-10 rounded-[9px]"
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
              className="h-10 rounded-[9px]"
              value={again}
              onChange={(e) => {
                setAgain(e.target.value);
              }}
            />
          )}
        </FormField>
        <div className="flex flex-col gap-2 rounded-[10px] bg-sunken p-3.5">
          <p className="font-semibold text-ink">Add the console to your authenticator app</p>
          <p className="text-[13px] text-ink-muted">Scan the code, or type the key, then enter the 6-digit code it shows.</p>
          {qr !== undefined ? (
            <img src={qr} alt="QR code for your authenticator app" className="size-[160px] self-start rounded-lg bg-white p-1" />
          ) : (
            <BoxSkeleton className="size-[160px] rounded-lg" />
          )}
          <code className="break-all text-[13px] text-ink">{d.secret}</code>
        </div>
        <CodeBoxes value={code} onChange={setCode} />
        {error !== undefined ? <ErrorNote error={error} /> : null}
        <Button
          type="submit"
          className="h-10 rounded-[9px] font-semibold"
          disabled={busy || password.length < 12 || password !== again || code.length !== 6}
        >
          Set password and sign in
        </Button>
      </form>
    </Frame>
  );
}
