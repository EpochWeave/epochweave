import { Button, useToast, BoxSkeleton } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWrite } from '../../shared/workspace/workspace';

/** The workspace logo: PNG, JPEG or WebP up to 256 KB. */
export function Logo({ disabled }: { disabled: boolean }): ReactElement {
  const logo = useRead<{ logo: string | null }>('workspace.logo');
  const set = useWrite<{ logo: string | null }>('workspace.setLogo');
  const toast = useToast();
  const [problem, setProblem] = useState<string>();
  const upload = (file: File): void => {
    setProblem(undefined);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setProblem('Use a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > 262_144) {
      setProblem('The logo must be 256 KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      set.mutate(
        { logo: typeof reader.result === 'string' ? reader.result : '' },
        {
          onSuccess: () => {
            toast({ tone: 'settled', message: 'Logo saved' });
          },
        },
      );
    };
    reader.readAsDataURL(file);
  };
  const src = logo.data?.logo ?? null;
  return (
    <div className="flex items-center gap-4">
      <div className="flex size-16 items-center justify-center overflow-hidden rounded-card border border-rule bg-sunken">
        {logo.isLoading ? (
          <BoxSkeleton className="size-full rounded-none" />
        ) : src ? (
          <img src={src} alt="Workspace logo" className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-xs text-ink-muted">No logo</span>
        )}
      </div>
      {disabled ? null : (
        <div className="flex flex-col gap-1">
          <div className="flex gap-2">
            <Button variant="outline" size="sm" asChild>
              <label>
                {src ? 'Replace logo' : 'Upload logo'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload(f);
                    e.target.value = '';
                  }}
                />
              </label>
            </Button>
            {src ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  set.mutate({ logo: null });
                }}
              >
                Remove
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-ink-muted">PNG, JPEG or WebP, up to 256 KB</p>
        </div>
      )}
      {problem ? <p className="text-sm text-refused">{problem}</p> : null}
      {set.error ? <ErrorNote error={set.error} /> : null}
    </div>
  );
}
