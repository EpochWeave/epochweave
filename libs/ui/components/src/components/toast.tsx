import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { cn } from '../domain/cn';

export interface Toast {
  readonly id: number;
  readonly tone: 'settled' | 'refused' | 'neutral';
  readonly message: string;
}

const ToastContext = createContext<((t: Omit<Toast, 'id'>) => void) | undefined>(undefined);

/** Say what just happened ("Saved", "Moved to Approved") without taking focus. */
export function useToast(): (t: Omit<Toast, 'id'>) => void {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast needs a ToastProvider');
  return ctx;
}

export function ToastProvider({ children }: { children: ReactNode }): ReactElement {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
  }, []);
  const notify = useCallback(
    (t: Omit<Toast, 'id'>) => {
      const id = ++next.current;
      setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
      setTimeout(() => {
        dismiss(id);
      }, 6000);
    },
    [dismiss],
  );
  const value = useMemo(() => notify, [notify]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div role="region" aria-label="Notifications" aria-live="polite" className="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn('flex items-start justify-between gap-3 rounded-overlay border bg-surface px-3 py-2 text-ink shadow-overlay', {
              'border-settled/40': t.tone === 'settled',
              'border-refused/40': t.tone === 'refused',
              'border-rule': t.tone === 'neutral',
            })}
          >
            <span className={cn({ 'text-refused': t.tone === 'refused' })}>{t.message}</span>
            <button
              type="button"
              aria-label="Dismiss"
              className="rounded-control p-0.5 text-ink-muted hover:bg-sunken"
              onClick={() => {
                dismiss(t.id);
              }}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
