import { Button, FormField } from '@ew/ui/components';
import type { Asked, FieldProps } from '@ew/shared/contracts';
import { CheckCircle2 } from 'lucide-react';
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { describeError } from '../../shared/api/client';
import { fromDraft, toDraft, type Draft } from '../../shared/format/values';
import type { FieldInfo } from '../../shared/metadata/metadata';
import { FieldInput } from '../records';

/** A question as the record forms draw a field. */
const asField = (a: Asked): FieldInfo =>
  ({
    id: `field:form.${a.key}`,
    type: 'field',
    definedBy: 'tenant',
    props: {
      object: 'form.form',
      key: a.key,
      type: a.type,
      label: a.label,
      required: a.required,
      ...(a.options ? { options: a.options.map((o) => ({ ...o })) } : {}),
      ...(a.currency !== undefined ? { currency: a.currency } : {}),
    } satisfies Partial<FieldProps>,
  }) as unknown as FieldInfo;

/** The questions of a form, one under another, and what is said once they were answered. */
export function FormBody({
  asked,
  button,
  thanks,
  onSend,
  children,
}: {
  asked: readonly Asked[];
  button: string | undefined;
  thanks: string | undefined;
  /** Saves the answers; the same id when it is tried again, so nothing is saved twice. */
  onSend: (id: string, values: Record<string, unknown>) => Promise<unknown>;
  /** More to send along, inside the form. */
  children?: ReactNode;
}): ReactElement {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<'open' | 'sending' | 'sent'>('open');
  const [problem, setProblem] = useState<string>();
  const id = useRef(crypto.randomUUID());
  const form = useRef<HTMLFormElement>(null);
  const draftOf = (a: Asked): Draft => drafts[a.key] ?? toDraft(asField(a).props, undefined);

  const send = async (): Promise<void> => {
    const values: Record<string, unknown> = {};
    const wrong: Record<string, string> = {};
    for (const a of asked) {
      const d = draftOf(a);
      const p = fromDraft(asField(a).props, d);
      if (!p.ok) wrong[a.key] = p.error;
      else if (p.value !== null) values[a.key] = p.value;
    }
    setErrors(wrong);
    setProblem(undefined);
    const [first] = Object.keys(wrong);
    if (first !== undefined) {
      form.current?.querySelector<HTMLElement>(`[data-question="${first}"] :is(input, textarea, select, button)`)?.focus();
      return;
    }
    if (Object.values(values).every((v) => v === false)) {
      setProblem('Fill in at least one answer.');
      return;
    }
    setState('sending');
    try {
      await onSend(id.current, values);
      setState('sent');
    } catch (e) {
      setState('open');
      setProblem(describeError(e));
    }
  };

  if (state === 'sent')
    return (
      <div role="status" className="flex flex-col items-start gap-4 py-6">
        <CheckCircle2 aria-hidden className="size-10 text-primary" strokeWidth={1.6} />
        <p className="max-w-prose text-lg whitespace-pre-line text-ink">{thanks ?? 'Thank you. It was sent.'}</p>
        <Button
          variant="outline"
          onClick={() => {
            id.current = crypto.randomUUID();
            setDrafts({});
            setState('open');
          }}
        >
          Send another
        </Button>
      </div>
    );
  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {asked.map((a) => (
        <div key={a.key} data-question={a.key}>
          <FormField
            label={a.required ? a.label : `${a.label} (optional)`}
            {...(a.help !== undefined ? { hint: a.help } : {})}
            {...(errors[a.key] !== undefined ? { error: errors[a.key] } : {})}
          >
            {(p) => (
              <FieldInput
                field={asField(a)}
                control={p}
                value={draftOf(a)}
                onChange={(d) => {
                  setDrafts((old) => ({ ...old, [a.key]: d }));
                }}
              />
            )}
          </FormField>
        </div>
      ))}
      {children}
      {problem !== undefined ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <Button type="submit" size="lg" className="h-11 self-start px-6 max-sm:w-full" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending' : (button ?? 'Send')}
      </Button>
    </form>
  );
}

/** A form as people see it: who asks and why beside the questions, or above them on a phone. */
export function FormLayout({
  client,
  logo,
  title,
  intro,
  children,
}: {
  client: string;
  logo: string | null;
  title: string;
  intro: string | undefined;
  children: ReactNode;
}): ReactElement {
  return (
    <div className="grid min-h-full flex-1 grid-rows-[auto_1fr] bg-paper lg:grid-rows-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="bg-thread-soft px-5 py-8 sm:px-10 lg:px-12 lg:py-16">
        <div className="max-w-md lg:sticky lg:top-16 lg:ml-auto">
          <p className="flex items-center gap-3 font-semibold text-ink">
            {logo !== null ? <img src={logo} alt="" className="max-h-11 max-w-40 object-contain" /> : null}
            {client}
          </p>
          <h1 className="mt-8 text-3xl leading-tight font-semibold tracking-tight text-balance text-ink lg:mt-12 lg:text-4xl">{title}</h1>
          {intro !== undefined && intro !== '' ? <p className="mt-4 whitespace-pre-line text-ink-muted">{intro}</p> : null}
        </div>
      </div>
      <div className="px-5 py-10 sm:px-10 lg:px-16 lg:py-16">
        <div className="max-w-lg">{children}</div>
      </div>
    </div>
  );
}
