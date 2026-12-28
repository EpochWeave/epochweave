import {
  Button,
  FormField,
  Input,
  SimpleDialog,
  StatusBadge,
  formatDateTime,
  useToast,
  Loading,
  RowsSkeleton,
  BoxSkeleton,
  TextSkeleton,
} from '@ew/ui/components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Laptop, ShieldCheck, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState, type ReactElement } from 'react';
import type { AccountInfo, SessionRow } from '../../shared/api/client';
import { saveFile } from '../../shared/ui/save-file';
import { useSession } from '../../shared/workspace/session';
import { ErrorNote } from '../../shared/ui/page';
import { useWorkspace } from '../../shared/workspace/workspace';
import { SettingRow, SettingsGroup } from '../../shared/ui/settings-rows';

/** "Chrome on macOS" from a browser's user agent; enough to tell your own devices apart. */
export function deviceName(ua: string | undefined): string {
  if (ua === undefined || ua === '') return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : undefined;
  const os = /iPhone|iPad/.test(ua)
    ? 'iPhone or iPad'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : undefined;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? ua.slice(0, 40);
}

const isPhone = (ua: string | undefined): boolean => ua !== undefined && /iPhone|Android|Mobile/.test(ua);

/** Your name, password, two-factor sign-in and where you are signed in. */
export function AccountSecurity(): ReactElement {
  const { api } = useSession();
  const account = useQuery({ queryKey: ['account'], queryFn: () => api.account() });
  if (account.error) return <ErrorNote error={account.error} />;
  if (!account.data)
    return (
      <Loading label="Loading your account">
        <div className="flex flex-col gap-8">
          {(
            [
              ['Account', 'Name', 'Email'],
              ['Signing in', 'Password', 'Two-factor sign-in'],
            ] as const
          ).map(([title, ...rows]) => (
            <SettingsGroup key={title} title={title}>
              {rows.map((label) => (
                <SettingRow key={label} label={label}>
                  {() => <BoxSkeleton className="h-8 w-full rounded-lg opacity-60 pointer-coarse:h-11" />}
                </SettingRow>
              ))}
            </SettingsGroup>
          ))}
          <SettingsGroup title="Where you're signed in">
            <RowsSkeleton rows={2} lead="icon" end={1} className="px-[18px] py-3" />
          </SettingsGroup>
        </div>
      </Loading>
    );
  return (
    <>
      <AccountGroup account={account.data} />
      <SignInGroup account={account.data} />
      <SessionsGroup />
    </>
  );
}

function AccountGroup({ account }: { account: AccountInfo }): ReactElement {
  const { api } = useSession();
  const qc = useQueryClient();
  const [name, setName] = useState(account.user.displayName);
  const [saved, setSaved] = useState(false);
  const rename = useMutation({
    mutationFn: (n: string) => api.rename(n),
    onSuccess: async () => {
      setSaved(true);
      await Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['account'] })]);
    },
  });
  const commit = (): void => {
    if (name.trim() !== '' && name.trim() !== account.user.displayName) rename.mutate(name.trim());
  };
  return (
    <SettingsGroup title="Account">
      <SettingRow label="Name" saved={saved}>
        {(p) => (
          <Input
            {...p}
            autoComplete="name"
            value={name}
            onChange={(e) => {
              setSaved(false);
              setName(e.target.value);
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
            }}
          />
        )}
      </SettingRow>
      <SettingRow label="Email">{(p) => <Input {...p} value={account.user.email} readOnly className="text-ink-muted" />}</SettingRow>
      {rename.error ? (
        <div className="px-[18px] py-3">
          <ErrorNote error={rename.error} />
        </div>
      ) : null}
    </SettingsGroup>
  );
}

function SignInGroup({ account }: { account: AccountInfo }): ReactElement {
  const [dialog, setDialog] = useState<'password' | 'mfa-on' | 'mfa-off'>();
  const { api } = useSession();
  const toast = useToast();
  const link = useMutation({
    mutationFn: () => api.requestPasswordReset(account.user.email),
    onSuccess: () => {
      toast({ tone: 'settled', message: `Link sent to ${account.user.email}` });
    },
  });
  const close = (): void => {
    setDialog(undefined);
  };
  return (
    <SettingsGroup title="Signing in">
      <SettingRow
        label="Password"
        description={
          account.hasPassword ? undefined : `You sign in with ${account.providers.join(', ')}. A link by email sets a password too.`
        }
      >
        {() =>
          account.hasPassword ? (
            <Button
              variant="outline"
              onClick={() => {
                setDialog('password');
              }}
            >
              <KeyRound aria-hidden />
              Change password
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={link.isPending || link.isSuccess}
              onClick={() => {
                link.mutate();
              }}
            >
              {link.isSuccess ? 'Link sent' : 'Email me a link'}
            </Button>
          )
        }
      </SettingRow>
      <SettingRow
        label="Two-factor sign-in"
        description={
          account.mfa ? 'A code from your authenticator app after the password.' : 'Ask for a code from your phone after the password.'
        }
      >
        {() => (
          <div className="flex flex-wrap items-center gap-3">
            {account.mfa ? (
              <>
                <StatusBadge tone="settled">
                  <ShieldCheck aria-hidden className="size-3.5" />
                  On
                </StatusBadge>
                <Button
                  variant="outline"
                  onClick={() => {
                    setDialog('mfa-off');
                  }}
                >
                  Turn off
                </Button>
              </>
            ) : (
              <Button
                variant="outline"
                disabled={!account.hasPassword}
                onClick={() => {
                  setDialog('mfa-on');
                }}
              >
                Turn on
              </Button>
            )}
          </div>
        )}
      </SettingRow>
      {link.error ? (
        <div className="px-[18px] py-3">
          <ErrorNote error={link.error} />
        </div>
      ) : null}
      {dialog === 'password' ? <ChangePassword onClose={close} /> : null}
      {dialog === 'mfa-on' ? <TurnOnMfa email={account.user.email} onClose={close} /> : null}
      {dialog === 'mfa-off' ? <TurnOffMfa onClose={close} /> : null}
    </SettingsGroup>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }): ReactElement {
  const { api } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const change = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: async () => {
      toast({ tone: 'settled', message: 'Password changed; other devices are signed out' });
      await qc.invalidateQueries({ queryKey: ['sessions'] });
      onClose();
    },
  });
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Change password"
      description="Every other device is signed out."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={change.isPending || current === '' || next.length < 12}
            onClick={() => {
              change.mutate();
            }}
          >
            Change password
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormField label="Current password">
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => {
                setCurrent(e.target.value);
              }}
            />
          )}
        </FormField>
        <FormField label="New password" hint="At least 12 characters.">
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => {
                setNext(e.target.value);
              }}
            />
          )}
        </FormField>
        {change.error ? <ErrorNote error={change.error} /> : null}
      </div>
    </SimpleDialog>
  );
}

/** Scan, confirm with a code, then keep the recovery codes. */
function TurnOnMfa({ email, onClose }: { email: string; onClose: () => void }): ReactElement {
  const { api } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const { settings } = useWorkspace();
  const setup = useQuery({ queryKey: ['mfa-setup'], queryFn: () => api.mfaSetup(), staleTime: Infinity, gcTime: 0, retry: false });
  const [qr, setQr] = useState<string>();
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>();
  useEffect(() => {
    if (!setup.data) return;
    let live = true;
    void QRCode.toDataURL(setup.data.uri, { margin: 1, width: 192, errorCorrectionLevel: 'M' }).then((url) => {
      if (live) setQr(url);
    });
    return () => {
      live = false;
    };
  }, [setup.data]);
  const enable = useMutation({
    mutationFn: () => api.mfaEnable(code.trim()),
    onSuccess: (r) => {
      setCodes(r.recoveryCodes);
    },
  });
  const finish = async (): Promise<void> => {
    await qc.invalidateQueries({ queryKey: ['account'] });
    toast({ tone: 'settled', message: 'Two-factor sign-in is on' });
    onClose();
  };
  if (codes !== undefined) {
    const text = `EpochWeave recovery codes for ${email}\n${formatDateTime(new Date().toISOString(), settings.locale.timeZone)}\nEach code works once.\n\n${codes.join('\n')}\n`;
    return (
      <SimpleDialog
        open
        onOpenChange={(o) => {
          if (!o) void finish();
        }}
        title="Keep your recovery codes"
        description="If you lose your phone, each code signs you in once. They are not shown again."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(text).then(() => {
                  toast({ tone: 'neutral', message: 'Codes copied' });
                });
              }}
            >
              Copy
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                saveFile(new Blob([text], { type: 'text/plain' }), 'epochweave-recovery-codes.txt');
              }}
            >
              Download
            </Button>
            <Button onClick={() => void finish()}>I have saved them</Button>
          </>
        }
      >
        <ul
          aria-label="Recovery codes"
          className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg bg-ink/[0.03] p-4 font-mono text-[14px] text-ink tabular-nums"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </SimpleDialog>
    );
  }
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Turn on two-factor sign-in"
      description="Scan the code with an authenticator app, then enter the 6 digits it shows."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={enable.isPending || code.trim().length !== 6 || !setup.data}
            onClick={() => {
              enable.mutate();
            }}
          >
            Turn on
          </Button>
        </>
      }
    >
      {setup.error ? (
        <ErrorNote error={setup.error} />
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="grid size-[192px] shrink-0 place-items-center self-center rounded-lg border border-hairline bg-white">
            {qr !== undefined ? (
              <img src={qr} alt="QR code for your authenticator app" className="size-[184px]" />
            ) : (
              <BoxSkeleton className="size-[168px]" />
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div>
              <p className="text-[13px] text-ink-muted">Can't scan? Type this key:</p>
              {setup.data ? (
                <p className="mt-1 font-mono text-[13px] text-ink select-all">{setup.data.secret.replace(/(.{4})/g, '$1 ').trim()}</p>
              ) : (
                <div className="mt-1 text-[13px]">
                  <TextSkeleton className="w-52" />
                </div>
              )}
            </div>
            <FormField label="Code">
              {(p) => (
                <Input
                  {...p}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, ''));
                  }}
                />
              )}
            </FormField>
            {enable.error ? <ErrorNote error={enable.error} /> : null}
          </div>
        </div>
      )}
    </SimpleDialog>
  );
}

function TurnOffMfa({ onClose }: { onClose: () => void }): ReactElement {
  const { api } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const off = useMutation({
    mutationFn: () => api.mfaDisable(password, code.trim()),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['account'] });
      toast({ tone: 'neutral', message: 'Two-factor sign-in is off' });
      onClose();
    },
  });
  return (
    <SimpleDialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Turn off two-factor sign-in"
      description="Your password alone will sign you in."
      actions={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={off.isPending || password === '' || code.trim().length < 6}
            onClick={() => {
              off.mutate();
            }}
          >
            Turn off
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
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
        <FormField label="Code" hint="From your authenticator app, or a recovery code.">
          {(p) => (
            <Input
              {...p}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
              }}
            />
          )}
        </FormField>
        {off.error ? <ErrorNote error={off.error} /> : null}
      </div>
    </SimpleDialog>
  );
}

function SessionsGroup(): ReactElement {
  const { api } = useSession();
  const qc = useQueryClient();
  const { settings } = useWorkspace();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api.sessions() });
  const refresh = () => qc.invalidateQueries({ queryKey: ['sessions'] });
  const end = useMutation({ mutationFn: (id: string) => api.endSession(id), onSuccess: refresh });
  const endOthers = useMutation({ mutationFn: () => api.endOtherSessions(), onSuccess: refresh });
  const list: SessionRow[] = sessions.data ?? [];
  const others = list.filter((s) => !s.current).length;
  return (
    <SettingsGroup title="Where you're signed in">
      {sessions.isLoading ? (
        <Loading label="Loading where you are signed in">
          <RowsSkeleton rows={2} lead="icon" end={1} className="px-[18px] py-3" />
        </Loading>
      ) : null}
      {list.map((s) => {
        const Icon = isPhone(s.userAgent) ? Smartphone : Laptop;
        return (
          <div key={s.id} className="flex items-center gap-3 px-[18px] py-3">
            <Icon aria-hidden className="size-[18px] shrink-0 text-ink-muted" strokeWidth={1.8} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-ink">{deviceName(s.userAgent)}</p>
              <p className="text-[13px] text-ink-muted tabular-nums">Signed in {formatDateTime(s.createdAt, settings.locale.timeZone)}</p>
            </div>
            {s.current ? (
              <StatusBadge tone="settled">This device</StatusBadge>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Sign out ${deviceName(s.userAgent)}`}
                disabled={end.isPending}
                onClick={() => {
                  end.mutate(s.id);
                }}
              >
                Sign out
              </Button>
            )}
          </div>
        );
      })}
      {others > 0 ? (
        <div className="flex justify-end px-[18px] py-3">
          <Button
            variant="outline"
            disabled={endOthers.isPending}
            onClick={() => {
              endOthers.mutate();
            }}
          >
            Sign out everywhere else
          </Button>
        </div>
      ) : null}
      {sessions.error || end.error || endOthers.error ? (
        <div className="px-[18px] py-3">
          <ErrorNote error={sessions.error ?? end.error ?? endOthers.error} />
        </div>
      ) : null}
    </SettingsGroup>
  );
}
