/** Workflows: what starts them and their steps. */
import { z } from 'zod';
import { fieldPathSchema } from './field-path';
import { identSchema, objectKeySchema } from './names';

/**
 * Values in workflow steps: plain JSON, where `{ "$formula": "..." }` anywhere inside is replaced
 * by the result of that formula (logic engine). Formulas see the trigger `record` (and `before` for
 * updates), `startedBy` (the person it acts for), the outputs of earlier steps by step id, and `item` inside an iterator. They read a linked
 * record through its link: `record.customer.phone` (ADR 0059).
 */
export const formulaRefSchema = z.object({ $formula: z.string().min(1).max(4000) }).strict();
export type WorkflowValue = null | string | number | boolean | { $formula: string } | WorkflowValue[] | { [key: string]: WorkflowValue };

export const workflowValueSchema: z.ZodType<WorkflowValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.string().max(10_000),
    z.number(),
    z.boolean(),
    formulaRefSchema,
    z.array(workflowValueSchema).max(500),
    z.record(z.string(), workflowValueSchema),
  ]),
);

/** Who a human task goes to: anyone holding one of the roles, or the listed people (formulas giving user ids). */
export const assigneesSchema = z
  .object({
    roles: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/))
      .max(20)
      .optional(),
    users: z.array(formulaRefSchema).max(20).optional(),
  })
  .strict()
  .refine((a) => (a.roles?.length ?? 0) + (a.users?.length ?? 0) > 0, 'Name at least one role or person');

/** ISO 8601 duration: P1D, PT4H, P1DT12H, PT30M. */
export const durationSchema = z.string().regex(/^P(?!$)(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?$/, 'ISO 8601 duration, e.g. PT4H or P2D');

const stepId = identSchema;

/** Named, typed outputs a step promises (code and extension steps). */
export const stepOutputsSchema = z
  .record(identSchema, z.enum(['text', 'number', 'money', 'bool', 'date']))
  .refine((o) => Object.keys(o).length <= 50, 'At most 50 outputs');

const stepBase = { id: stepId, name: z.string().max(120).optional() };

/** Something an AI step finds out from its data: a value of one kind, or one of a few choices. */
export const aiQuestionSchema = z
  .object({
    key: identSchema,
    label: z.string().min(1).max(200),
    type: z.enum(['text', 'number', 'bool', 'date', 'choice']),
    choices: z
      .array(z.object({ id: z.string().min(1).max(60), label: z.string().min(1).max(120) }).strict())
      .min(2)
      .max(40)
      .optional(),
  })
  .strict()
  .refine((q) => (q.type === 'choice') === (q.choices !== undefined), 'Choices go with a question of the kind "choice", and only with it')
  .refine(
    (q) => new Set(q.choices?.map((c) => c.label.trim().toLowerCase())).size === (q.choices?.length ?? 0),
    'Two choices are the same',
  );
export type AiQuestion = z.infer<typeof aiQuestionSchema>;

export interface WorkflowStep {
  id: string;
  name?: string | undefined;
  type:
    | 'recordCreate'
    | 'recordUpdate'
    | 'recordTransition'
    | 'recordUpsert'
    | 'recordDelete'
    | 'recordFind'
    | 'recordGroups'
    | 'share'
    | 'command'
    | 'branch'
    | 'onlyIf'
    | 'iterator'
    | 'delay'
    | 'fail'
    | 'approval'
    | 'form'
    | 'notify'
    | 'sendEmail'
    | 'httpRequest'
    | 'code'
    | 'extension'
    | 'publishEvent'
    | 'aiAgent'
    | 'connectorAction';
  [key: string]: unknown;
}

/** "<module>.<name>@<version>" of a module event (see moduleEventSchema). */
const MODULE_EVENT_REF = z.string().regex(/^[a-z][a-z0-9-]{1,39}\.[a-z][a-zA-Z0-9]{0,39}@[1-9]\d{0,2}$/);

const connectionKey = z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/);

/** Names of connector actions, triggers, inputs and fields (snake case allowed, as imported APIs use it). */
const connectorName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/);

/** The connector and version a step or trigger was made with (ADR 0040); runs keep using that version. */
const connectorPin = {
  connector: z
    .string()
    .regex(/^[a-z][a-z0-9-]{1,39}$/)
    .optional(),
  version: z
    .string()
    .regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'A version such as 1.0.0')
    .optional(),
};

const findCondition = z
  .object({
    field: identSchema,
    op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'in', 'isNull']),
    value: workflowValueSchema.optional(),
  })
  .strict();
/** Which records: every one of these must hold; one with `or` holds when it or any of those does. */
const findFilterSchema = z.array(findCondition.extend({ or: z.array(findCondition).min(1).max(5).optional() })).max(20);

const groupsCondition = z
  .object({
    field: fieldPathSchema,
    op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull']),
    value: workflowValueSchema.optional(),
  })
  .strict();

export const workflowStepSchema: z.ZodType<WorkflowStep> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z
      .object({ ...stepBase, type: z.literal('recordCreate'), object: objectKeySchema, values: z.record(identSchema, workflowValueSchema) })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('recordUpdate'),
        object: objectKeySchema,
        record: formulaRefSchema,
        values: z.record(identSchema, workflowValueSchema),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('recordTransition'),
        object: objectKeySchema,
        record: formulaRefSchema,
        event: z.string().min(1).max(60),
      })
      .strict(),
    /** Change the one record whose `match` field holds the value given for it, or make it when there is none. */
    z
      .object({
        ...stepBase,
        type: z.literal('recordUpsert'),
        object: objectKeySchema,
        match: identSchema,
        values: z.record(identSchema, workflowValueSchema),
      })
      .strict(),
    /** Later steps still have what the record held. */
    z.object({ ...stepBase, type: z.literal('recordDelete'), object: objectKeySchema, record: formulaRefSchema }).strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('recordFind'),
        object: objectKeySchema,
        filter: findFilterSchema.optional(),
        sort: z
          .array(z.object({ field: identSchema, direction: z.enum(['asc', 'desc']) }).strict())
          .max(3)
          .optional(),
        /** Take only the first ones. Without it the run fails when more than 100 match, so nothing acts on a partial list. */
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('recordGroups'),
        object: objectKeySchema,
        /** Up to three fields or relation.field paths; `as` names the value for later steps. */
        groupBy: z.array(z.object({ field: fieldPathSchema, as: identSchema }).strict()).max(3),
        /** Number or money fields of the object, added up per group (named by the field); with none, the groups are only counted. */
        sums: z.array(identSchema).max(6),
        filter: z
          .array(
            groupsCondition
              .extend({ or: z.array(groupsCondition).min(1).max(5).optional() })
              .refine((f) => f.or === undefined || [f, ...f.or].every((x) => !x.field.includes('.')), {
                error: '"or" compares the fields of the object itself',
              }),
          )
          .max(20)
          .optional(),
        /** The run fails if there are more groups than this, so nothing acts on a partial list. */
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict(),
    /** Pick one out of several, so that work is shared out: among the people of a role, or the records of a list. */
    z
      .object({
        ...stepBase,
        type: z.literal('share'),
        among: z.union([
          z.object({ role: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/) }).strict(),
          z.object({ list: formulaRefSchema }).strict(),
        ]),
        /** turn: one after the other, run after run. fewest: who has the fewest records of `load`. random: by chance. */
        how: z.enum(['turn', 'fewest', 'random']),
        load: z
          .object({
            object: objectKeySchema,
            /** The field that says whose a record is. */
            field: identSchema,
            filter: findFilterSchema.optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .refine((s) => (s.how === 'fewest') === (s.load !== undefined), 'What is counted goes with "fewest", and only with it'),
    z
      .object({
        ...stepBase,
        type: z.literal('command'),
        command: z.string().regex(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/),
        input: workflowValueSchema,
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('branch'),
        branches: z
          .array(
            z
              .object({
                when: z.string().min(1).max(4000),
                label: z.string().max(120).optional(),
                steps: z.array(workflowStepSchema).max(200),
              })
              .strict(),
          )
          .min(1)
          .max(20),
        otherwise: z.array(workflowStepSchema).max(200).optional(),
      })
      .strict(),
    z
      .object({ ...stepBase, type: z.literal('iterator'), over: formulaRefSchema, steps: z.array(workflowStepSchema).min(1).max(200) })
      .strict(),
    /** Go on only when this is true. If not, the rest of this list of steps is left out: of the workflow, of a path, or for this item. */
    z.object({ ...stepBase, type: z.literal('onlyIf'), when: z.string().min(1).max(4000) }).strict(),
    /** Stop the run with a message saying why (a branch's "otherwise" when the record is not ready). */
    z.object({ ...stepBase, type: z.literal('fail'), message: workflowValueSchema }).strict(),
    z
      .object({ ...stepBase, type: z.literal('delay'), for: durationSchema.optional(), until: formulaRefSchema.optional() })
      .strict()
      .refine((d) => (d.for === undefined) !== (d.until === undefined), 'Give either "for" or "until"'),
    z
      .object({
        ...stepBase,
        type: z.literal('approval'),
        title: z.string().min(1).max(200),
        description: workflowValueSchema.optional(),
        assignees: assigneesSchema,
        timeout: durationSchema.optional(),
        /** What happens when nobody decides in time: continue with decision "expired", or fail the run. */
        onTimeout: z.enum(['continue', 'fail']).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('form'),
        title: z.string().min(1).max(200),
        assignees: assigneesSchema,
        fields: z
          .array(
            z
              .object({
                key: identSchema,
                label: z.string().min(1).max(120),
                type: z.enum(['text', 'number', 'money', 'bool', 'date']),
                required: z.boolean().optional(),
              })
              .strict(),
          )
          .min(1)
          .max(50),
        timeout: durationSchema.optional(),
        onTimeout: z.enum(['continue', 'fail']).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('code'),
        language: z.literal('javascript'),
        /** A function body that receives `input` and returns JSON. Runs sandboxed: no network, no files, bounded time and memory. */
        source: z.string().min(1).max(100_000),
        input: workflowValueSchema.optional(),
        /** Declared outputs: later steps can use them in formulas. Without them the output is kept but not typed. */
        outputs: stepOutputsSchema.optional(),
        timeoutMs: z.number().int().min(10).max(5000).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('extension'),
        /** "<module key>.<extension id>" of a workflow.step extension of an installed module. */
        extension: z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-zA-Z0-9]{0,39}$/),
        input: workflowValueSchema.optional(),
        outputs: stepOutputsSchema.optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('httpRequest'),
        /** A web API connection of the workspace (its key). */
        connection: z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/),
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
        /** Path under the connection's base URL. */
        path: workflowValueSchema,
        query: z.record(z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/), workflowValueSchema).optional(),
        headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/), workflowValueSchema).optional(),
        body: workflowValueSchema.optional(),
        /** Fields of the JSON response that later steps use; status and ok are always there. */
        outputs: stepOutputsSchema.optional(),
        /** Fail the run on a 4xx or 5xx answer (default). With false, later steps check `ok`. */
        failOnError: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('notify'),
        /** Everyone with one of the roles, and the people named: their ids, such as a person field of the record. */
        to: z
          .object({ roles: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/)).max(20), people: z.array(workflowValueSchema).max(20) })
          .partial()
          .strict()
          .refine((t) => (t.roles?.length ?? 0) + (t.people?.length ?? 0) > 0, 'Name at least one role or person'),
        title: workflowValueSchema,
        text: workflowValueSchema.optional(),
        /** What it opens: the id of a record of the object. Without it, the record the workflow started with. */
        opens: z.object({ object: objectKeySchema, record: workflowValueSchema }).strict().optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('sendEmail'),
        /** An SMTP connection of the workspace (its key). */
        connection: z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/),
        /** One address or a list. */
        to: workflowValueSchema,
        cc: workflowValueSchema.optional(),
        subject: workflowValueSchema,
        text: workflowValueSchema,
        html: workflowValueSchema.optional(),
        /** Documents (ADR 0047) made when the email is sent: which one, and of which record (its id). */
        attachments: z
          .array(z.object({ document: z.string().regex(/^document:[a-zA-Z0-9._-]{3,160}$/), record: workflowValueSchema }).strict())
          .max(5)
          .optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('publishEvent'),
        /**
         * "<module>.<name>@<version>": an event the module that defines this workflow publishes.
         * Only that module's workflows may publish it; the workspace's own workflows listen to it.
         */
        event: MODULE_EVENT_REF,
        payload: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/), workflowValueSchema),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('connectorAction'),
        /** A connector connection of the workspace (its key) (ADR 0038). */
        connection: connectionKey,
        ...connectorPin,
        action: connectorName,
        input: z.record(connectorName, workflowValueSchema).optional(),
        /** The action's result fields later steps use (the editor fills them from the action); status and ok are always there. */
        outputs: stepOutputsSchema.optional(),
        /** Fail the run when the service answers with an error (default). With false, later steps check `ok`. */
        failOnError: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('aiAgent'),
        /** What to write, such as "Summarise these sales for the team in five lines", or what to know for the questions. */
        instructions: workflowValueSchema,
        /** The data to work from (earlier steps' results); sent to the workspace's model. */
        input: workflowValueSchema.optional(),
        /** About how long the text may be. */
        maxWords: z.number().int().min(10).max(2000).optional(),
        /** Answered from the data instead of writing a text. Later steps use each answer by its key; what the data does not say is empty. */
        questions: z
          .array(aiQuestionSchema)
          .min(1)
          .max(20)
          .refine((q) => new Set(q.map((x) => x.key)).size === q.length, 'Every question needs a key of its own')
          .optional(),
      })
      .strict(),
  ]),
);

export const workflowTriggerSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('recordEvent'),
      object: objectKeySchema,
      /** saved: created or updated. */
      event: z.enum(['created', 'updated', 'saved', 'deleted', 'restored', 'transitioned']),
      /** updated and saved: a change counts only when one of these fields changed. */
      fields: z.array(identSchema).min(1).max(50).optional(),
      /** Start only when this formula (over `record`, and `before` for updates) is true. */
      condition: z.string().min(1).max(4000).optional(),
      /** transitioned: only for this event or target state. */
      transitionEvent: z.string().max(60).optional(),
      toState: z.string().max(60).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('manual'),
      object: objectKeySchema.optional(),
      /** Runs once for all the records chosen in a list, which formulas see as `records`; without it, once for each. */
      many: z.boolean().optional(),
      /** Offered on every page to those who look after the setup while there are no records of this object: what gets a system ready. */
      whileNone: objectKeySchema.optional(),
    })
    .strict()
    .refine((t) => t.object === undefined || t.whileNone === undefined, 'What is offered while there is nothing runs on no record'),
  z
    .object({
      type: z.literal('schedule'),
      /** Five-field cron ("minute hour day month weekday"), e.g. "30 8 * * 1-5". */
      cron: z.string().min(9).max(120),
      /** IANA time zone; default: the workspace's. */
      timeZone: z.string().max(64).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('webhook'),
      /** The URL path: POST /v1/hooks/<workspace>/<path>, signed with the workflow's secret. */
      path: z.string().regex(/^[a-z0-9-]{3,60}$/),
      /** The JSON fields of the request body that formulas see as `payload` (others are ignored). */
      fields: stepOutputsSchema.default({}),
    })
    .strict(),
  z
    .object({
      type: z.literal('connector'),
      /** A connector connection of the workspace (its key) (ADR 0038). */
      connection: connectionKey,
      ...connectorPin,
      /** The connector's trigger: polled by the platform or sent by the service to the workflow's own address. */
      trigger: connectorName,
      /** The trigger's settings (such as which channel or board). */
      input: z.record(connectorName, z.union([z.string().max(2000), z.number(), z.boolean()])).optional(),
      /** The item fields that formulas see as `payload` (the editor fills them from the trigger). */
      fields: stepOutputsSchema.default({}),
      /** Start only when this formula (over `payload`) is true. */
      condition: z.string().min(1).max(4000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('moduleEvent'),
      /** "<module>.<name>@<version>" of an event an installed module publishes; formulas see its payload as `event`. */
      event: MODULE_EVENT_REF,
      /** Start only when this formula (over `event`) is true. */
      condition: z.string().min(1).max(4000).optional(),
    })
    .strict(),
]);
export type WorkflowTrigger = z.infer<typeof workflowTriggerSchema>;

/**
 * A workflow: steps that run when something happens. A run acts as the person (or agent) whose
 * change started it, so automation never does more than that person may. Scheduled and webhook
 * runs act as the person who last saved the workflow.
 */
export const workflowPropsSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  trigger: workflowTriggerSchema,
  steps: z.array(workflowStepSchema).min(1).max(200),
  enabled: z.boolean().optional(),
});
export type WorkflowProps = z.infer<typeof workflowPropsSchema>;
