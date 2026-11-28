import { z } from 'zod';
import { idSchema } from './base.js';

export function evidenceDocumentReferences(body: string) {
  return [...body.matchAll(/(!?)\[([^\]\r\n]{1,512})\]\(evidence:([0-9a-f-]{36})\)/gi)].flatMap((match) => {
    const fileId = idSchema.safeParse(match[3]);
    return fileId.success && match[2] !== undefined && match.index !== undefined
      ? [{fileId:fileId.data.toLowerCase(),image:match[1]==='!',label:match[2],start:match.index,end:match.index+match[0].length}]
      : [];
  });
}
export const evidenceDocumentSchema = z.strictObject({
  body: z.string().trim().min(1).max(20_000),
}).superRefine(({body}, context) => {
  const refs = evidenceDocumentReferences(body);
  if (refs.length > 100)
    context.addIssue({code:'custom',path:['body'],message:'画板最多含 100 个附件引用。'});
  if (/(?:!?\[[^\]\n]*\]\(evidence:)/i.test(
    refs.reduceRight((text, item) => text.slice(0,item.start)+text.slice(item.end),body)))
    context.addIssue({code:'custom',path:['body'],message:'画板包含无效的附件引用。'});
  const modes = new Map<string, boolean>();
  for (const {fileId,image} of refs) {
    if (modes.has(fileId) && modes.get(fileId)!==image) {
      context.addIssue({code:'custom',path:['body'],message:'同一文件须使用同一种展示方式。'});
      break;
    }
    modes.set(fileId,image);
  }
});
export const evidenceDocumentFileSchema = z.strictObject({
  fileId: idSchema,
  originalName: z.string(),
  mediaType: z.string(),
  fileAvailable: z.boolean(),
  downloadPath: z.string(),
});
export type EvidenceDocument = z.infer<typeof evidenceDocumentSchema>;
export type EvidenceDocumentFile = z.infer<typeof evidenceDocumentFileSchema>;
