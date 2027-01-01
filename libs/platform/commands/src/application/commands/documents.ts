import { z } from 'zod';
import { documentProblems, documentPropsSchema, type DocumentProps, type DocumentSetup, type PrintedDocument } from '@ew/shared/contracts';
import type { DocumentService } from '@ew/platform/documents';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';

/** PDFs of records (ADR 0047). Whoever may read a record may make its documents. */
export function documentCommands(deps: {
  documents: Pick<DocumentService, 'make' | 'print'>;
  layout: (tenantId: string, id: string) => Promise<DocumentProps>;
  setup: (tenantId: string) => Promise<DocumentSetup>;
}): AnyCommand[] {
  const make = async (ctx: CommandContext, layout: DocumentProps, id: string): Promise<{ name: string; type: string; base64: string }> => {
    const made = await deps.documents.make({ tenantId: ctx.tenantId, actor: ctx.actor }, ctx.access, layout, id);
    return { name: made.name, type: 'application/pdf', base64: Buffer.from(made.bytes).toString('base64') };
  };
  /** A layout that is not saved yet, checked, and tried in every stage: there might be no record in the right one. */
  const draft = async (tenantId: string, given: DocumentProps): Promise<DocumentProps> => {
    const problems = documentProblems(given, await deps.setup(tenantId));
    if (problems.length > 0) throw new DomainError('VALIDATION_FAILED', `This document ${problems.join('; it ')}`);
    const { stages: _anyStage, ...layout } = given;
    return layout;
  };
  const tried = z.object({ layout: documentPropsSchema, id: z.uuid() });
  return [
    defineCommand({
      name: 'documents.render',
      title: 'Make a document',
      description:
        "A PDF of a record, such as a quote or a receipt, from one of the workspace's document layouts. Answers with the file's name and its content in base64.",
      requires: 'member',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Record page > Documents', ai: true },
      input: z.object({ document: z.string().max(200), id: z.uuid() }),
      handler: async (ctx, i) => make(ctx, await deps.layout(ctx.tenantId, i.document), i.id),
    }),
    defineCommand({
      name: 'documents.preview',
      title: 'Try a document layout',
      description: 'The PDF a layout that is not saved yet would make of a record.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Builder > an object > Documents > Preview', ai: true },
      input: tried,
      handler: async (ctx, i) => make(ctx, await draft(ctx.tenantId, i.layout), i.id),
    }),
    defineCommand({
      name: 'documents.page',
      title: 'What a document layout prints',
      description: 'The text a layout that is not saved yet would print of a record, part by part.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Builder > an object > Documents > the page beside the form', ai: true },
      input: tried,
      handler: async (ctx, i): Promise<PrintedDocument> =>
        deps.documents.print({ tenantId: ctx.tenantId, actor: ctx.actor }, ctx.access, await draft(ctx.tenantId, i.layout), i.id),
    }),
  ];
}
