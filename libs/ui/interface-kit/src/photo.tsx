import { cn } from '@ew/ui/components';
import { createContext, useContext, useEffect, useRef, useState, type ReactElement } from 'react';

/** Asks the app for a picture and gives its address in this page, or nothing when there is none to show. */
export const Pictures = createContext<(photo: string, large: boolean) => Promise<string | undefined>>(() => Promise.resolve(undefined));

/** A photo of a record. It is asked for when it comes near the screen. */
export function Photo({ id, large = false, className }: { id: string | undefined; large?: boolean; className?: string }): ReactElement {
  const ask = useContext(Pictures);
  const box = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<{ readonly id: string; readonly src: string | undefined }>();
  useEffect(() => {
    const el = box.current;
    if (!el || id === undefined) return undefined;
    let gone = false;
    const watch = new IntersectionObserver(
      (seen) => {
        if (!seen.some((s) => s.isIntersecting)) return;
        watch.disconnect();
        void ask(id, large).then((src) => {
          if (!gone) setShown({ id, src });
        });
      },
      { rootMargin: '300px' },
    );
    watch.observe(el);
    return () => {
      gone = true;
      watch.disconnect();
    };
  }, [id, large, ask]);
  const src = shown?.id === id ? shown?.src : undefined;
  return (
    <span ref={box} className={cn('block size-full bg-sunken', className)}>
      {src !== undefined ? <img src={src} alt="" className="block size-full object-cover" /> : null}
    </span>
  );
}
