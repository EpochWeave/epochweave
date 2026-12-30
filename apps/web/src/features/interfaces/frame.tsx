import { fromInterfaceSchema, INTERFACE_WIRE, type FromInterface, type InterfaceState, type ToInterface } from '@ew/shared/contracts';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { describeError } from '../../shared/api/client';

export type Sent = Pick<Extract<FromInterface, { type: 'send' }>, 'values' | 'lines' | 'total'>;

/** How long a browser counts a press as recent (user activation). */
const PRESS_LASTS_MS = 5000;

/**
 * An interface in its isolated page (ADR 0051). It is given the state and nothing else, and what it
 * asks for is checked here. A page that leaves its address is taken down: it would carry off what it was shown.
 */
export function InterfaceFrame({
  name,
  at,
  state,
  onPick,
  onSend,
  onPhoto,
}: {
  name: string;
  /** Which package: key and version. */
  at: { readonly key: string; readonly version: string };
  state: InterfaceState;
  onPick: (need: string) => void;
  onSend: (sent: Sent) => Promise<void>;
  /** A picture of a record it was given; nothing when there is none to show. */
  onPhoto: (photo: string, large: boolean) => Promise<Blob | null>;
}): ReactElement {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ state, onPick, onSend, onPhoto });
  const [ready, setReady] = useState(false);
  const [left, setLeft] = useState(false);
  const loads = useRef(0);
  const sending = useRef(false);
  const appPressed = useRef(0);

  useEffect(() => {
    latest.current = { state, onPick, onSend, onPhoto };
    if (ready) say(frame.current, { wire: INTERFACE_WIRE, type: 'show', state });
  }, [state, onPick, onSend, onPhoto, ready]);

  useEffect(() => {
    const hear = (e: MessageEvent<unknown>): void => {
      if (frame.current === null || e.source !== frame.current.contentWindow) return;
      const m = fromInterfaceSchema.safeParse(e.data);
      if (!m.success) return;
      if (m.data.type === 'ready') {
        setReady(true);
        say(frame.current, { wire: INTERFACE_WIRE, type: 'show', state: latest.current.state });
      } else if (m.data.type === 'pick') latest.current.onPick(m.data.need);
      else if (m.data.type === 'photo') {
        const { photo, large } = m.data;
        const give = (picture: Blob | null): void => {
          say(frame.current, { wire: INTERFACE_WIRE, type: 'photo', photo, large, picture });
        };
        latest.current.onPhoto(photo, large).then(give, () => {
          give(null);
        });
      } else {
        const { id, values, lines, total } = m.data;
        const answer = (ok: boolean, message?: string): void => {
          say(frame.current, { wire: INTERFACE_WIRE, type: 'sent', id, ok, ...(message !== undefined ? { message } : {}) });
        };
        const refuse = (): void => {
          answer(false, 'It was not saved. Wait a moment and press the button again.');
        };
        if (sending.current) {
          refuse();
          return;
        }
        sending.current = true;
        // Records are made when a person presses something in the interface, one at a time, never by the
        // code alone. A press in the app around it counts as recent too, so what is asked soon after one
        // waits until that press no longer counts: what still does then was pressed in the interface.
        const wait = Math.max(0, appPressed.current + PRESS_LASTS_MS + 50 - Date.now());
        const go = async (): Promise<void> => {
          // Taken down while it waited.
          if (frame.current === null) return;
          try {
            const pressedHere = (navigator.userActivation?.isActive ?? true) && Date.now() - appPressed.current > PRESS_LASTS_MS;
            if (pressedHere) {
              await latest.current.onSend({ values, lines, ...(total !== undefined ? { total } : {}) });
              answer(true);
            } else refuse();
          } catch (err) {
            answer(false, describeError(err));
          } finally {
            sending.current = false;
          }
        };
        if (wait === 0) void go();
        else setTimeout(() => void go(), wait);
      }
    };
    const pressed = (): void => {
      appPressed.current = Date.now();
    };
    // A press that opened this page came before it could be seen here.
    pressed();
    window.addEventListener('message', hear);
    // Presses inside the interface never reach these: it is another document.
    window.addEventListener('pointerdown', pressed, true);
    window.addEventListener('keydown', pressed, true);
    return () => {
      window.removeEventListener('message', hear);
      window.removeEventListener('pointerdown', pressed, true);
      window.removeEventListener('keydown', pressed, true);
    };
  }, []);

  if (left)
    return (
      <p role="alert" className="m-auto max-w-md p-8 text-center text-ink-muted">
        {name} tried to open another page and was stopped. Tell whoever looks after this workspace.
      </p>
    );
  return (
    <iframe
      ref={frame}
      title={name}
      src={`/v1/interfaces/${at.key}/${at.version}/frame`}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      onLoad={() => {
        loads.current += 1;
        if (loads.current > 1) setLeft(true);
      }}
      className="block size-full border-0"
    />
  );
}

function say(frame: HTMLIFrameElement | null, m: ToInterface): void {
  // A sandboxed page has no origin to name.
  frame?.contentWindow?.postMessage(m, '*');
}
