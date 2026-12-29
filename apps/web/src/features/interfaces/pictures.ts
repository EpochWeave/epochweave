import { useCallback, useEffect, useRef } from 'react';
import type { FileLinks } from '../../shared/format/files';
import { useQuietCommand } from '../../shared/workspace/workspace';

const RECORDS_ASKED = 100;

/**
 * Pictures of records for an isolated page, which cannot load any address itself. `owners` says which
 * record each photo it was given is on, so it gets no other. Links are asked for together.
 */
export function usePictures(
  object: string | undefined,
  owners: ReadonlyMap<string, string>,
): (photo: string, large: boolean) => Promise<Blob | null> {
  const command = useQuietCommand();
  const now = useRef({ object, owners });
  useEffect(() => {
    now.current = { object, owners };
  }, [object, owners]);
  const waiting = useRef<{ readonly records: Set<string>; readonly links: Promise<Readonly<Record<string, FileLinks>>> }>(undefined);

  const links = useCallback(
    (record: string): Promise<Readonly<Record<string, FileLinks>>> => {
      const open = waiting.current;
      if (open && (open.records.has(record) || open.records.size < RECORDS_ASKED)) {
        open.records.add(record);
        return open.links;
      }
      const records = new Set([record]);
      const asked = new Promise<void>((go) => {
        setTimeout(go, 20);
      }).then(async () => {
        if (waiting.current?.records === records) waiting.current = undefined;
        return (
          await command<{ files: Readonly<Record<string, FileLinks>> }>('files.links', {
            object: now.current.object,
            records: [...records],
          })
        ).files;
      });
      waiting.current = { records, links: asked };
      return asked;
    },
    [command],
  );

  return useCallback(
    async (photo, large) => {
      const record = now.current.owners.get(photo);
      if (record === undefined) return null;
      const link = (await links(record))[photo];
      const src = large ? (link?.view ?? link?.preview) : (link?.preview ?? link?.view);
      if (src === undefined) return null;
      // Not from the browser's cache: a copy kept for an <img> does not say that code may read it.
      const answer = await fetch(src, { cache: 'no-store', credentials: 'omit' });
      return answer.ok ? await answer.blob() : null;
    },
    [links],
  );
}
