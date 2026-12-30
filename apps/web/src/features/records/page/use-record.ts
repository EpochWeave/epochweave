import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { describeError } from '../../../shared/api/client';
import { useRead, useWrite } from '../../../shared/workspace/workspace';
import type { RecordJson } from '../../../shared/format/values';

export interface RecordEditor {
  readonly record: RecordJson;
  /** Save one value; resolves to an error message, or undefined when it saved. */
  readonly save: (key: string, value: unknown) => Promise<string | undefined>;
  readonly saving: boolean;
  readonly replace: (r: RecordJson) => void;
  /** Waits for the values still being saved; gives the record as it then is, or why one was not saved. */
  readonly settled: () => Promise<{ readonly record: RecordJson; readonly problem?: string | undefined }>;
}

/**
 * The record a page shows and changes. It keeps the latest version it saved, so two quick edits
 * in a row never send a version the server already moved past.
 */
export function useRecordEditor(loaded: RecordJson): RecordEditor {
  const [record, setRecord] = useState(loaded);
  const latest = useRef(loaded);
  useEffect(() => {
    if (loaded.version >= latest.current.version) {
      latest.current = loaded;
      setRecord(loaded);
    }
  }, [loaded]);
  const update = useWrite<{ object: string; id: string; version: number; values: Record<string, unknown> }, RecordJson>('records.update');
  const replace = (r: RecordJson): void => {
    latest.current = r;
    setRecord(r);
  };
  // Saves go one after the other, so the second never carries the version from before the first.
  const queue = useRef<Promise<string | undefined>>(Promise.resolve(undefined));
  const save = (key: string, value: unknown): Promise<string | undefined> => {
    const saved = queue.current.then(() => send(key, value));
    queue.current = saved;
    return saved;
  };
  const settled = async (): Promise<{ record: RecordJson; problem?: string | undefined }> => {
    const problem = await queue.current;
    // It is said once: pressing again goes ahead with the record as it is.
    queue.current = Promise.resolve(undefined);
    return { record: latest.current, problem };
  };
  const send = async (key: string, value: unknown): Promise<string | undefined> => {
    const cur = latest.current;
    try {
      const r = await update.mutateAsync({ object: cur.object, id: cur.id, version: cur.version, values: { [key]: value } });
      replace(r);
      return undefined;
    } catch (e) {
      return describeError(e);
    }
  };
  return { record, save, saving: update.isPending, replace, settled };
}

/** What you may do with the record on screen. Only a hint for what to offer: the server checks each change. */
export interface RecordRights {
  /** May change its fields (false while the record or its document is locked). */
  readonly update: boolean;
  readonly delete: boolean;
  /** May move it along its flow, run its workflows and share it; a lock does not stop these. */
  readonly move?: boolean;
  /** Not known yet: nothing is offered, and room is kept for what may be. */
  readonly asking?: boolean;
  /** Why it cannot change now (posted, paid), and the fields that still may. */
  readonly locked?: { readonly reason: string; readonly editable: readonly string[] };
}

const NONE: RecordRights = { update: false, delete: false };
const ASKING: RecordRights = { ...NONE, asking: true };

/** Whether a field of the record can be changed by the person now. */
export function canEditField(rights: RecordRights, field: string): boolean {
  return rights.update || (rights.locked?.editable.includes(field) ?? false);
}
const RightsContext = createContext<RecordRights>(NONE);
export const RecordRightsProvider = RightsContext.Provider;

/** The rights for the record its frame shows (none until they are known). */
export function useRecordRights(): RecordRights {
  return useContext(RightsContext);
}

/** Ask the server what you may do with a record. */
export function useRightsFor(record: RecordJson): RecordRights {
  const r = useRead<RecordRights>('records.access', { object: record.object, id: record.id });
  return r.data ?? (r.isLoading ? ASKING : NONE);
}
