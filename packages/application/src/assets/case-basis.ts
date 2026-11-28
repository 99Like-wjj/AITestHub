import type { z } from 'zod';
import {
  basisRefSchema,
  materialStoredSchema,
} from '../../../contracts/src/domain.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type { SqlExecutor } from '../../../persistence/src/database.js';
import type { PersonalFileReader } from '../conversations/references.js';
import { DomainError } from '../errors.js';

type BasisRef = z.infer<typeof basisRefSchema>;

function unavailable(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message, 422);
}

export async function verifyCaseBasis(
  tx: SqlExecutor,
  actor: ActorContext,
  projectId: string,
  basisVersionId: string,
  refs: BasisRef[],
  reader: PersonalFileReader | undefined,
): Promise<BasisRef[]> {
  if (!refs.some((ref) => ref.quote)) return refs;
  if (!reader) unavailable('当前无法读取原件来核对需求原文。');
  const candidates = (
    await tx.query<{ materials: unknown[]; version_no: number }>(
      'SELECT materials,version_no FROM app.requirement_versions WHERE id=$1 AND project_id=$2',
      [basisVersionId, projectId],
    )
  ).rows[0];
  if (!candidates) unavailable('无法定位本次用例的需求资料版本。');
  const materials = new Map(
    candidates.materials.map((entry) => {
      const material = materialStoredSchema.parse(entry);
      return [material.id, material];
    }),
  );
  const loaded = new Map<
    string,
    Awaited<ReturnType<PersonalFileReader['readText']>>
  >();
  const result: BasisRef[] = [];
  for (const ref of refs) {
    if (!ref.quote) {
      result.push(ref);
      continue;
    }
    const material = ref.objectId ? materials.get(ref.objectId) : undefined;
    if (
      ref.kind !== 'material' ||
      ref.revisionId !== basisVersionId ||
      !ref.locator?.trim() ||
      (ref.readability !== 'readable' && ref.readability !== 'partial') ||
      !material?.fileResourceId
    )
      unavailable('需求原文需要本次资料版本中的材料标识和定位。');
    let content = loaded.get(material.fileResourceId);
    if (!content) {
      content = await reader.readText(actor, material.fileResourceId);
      loaded.set(material.fileResourceId, content);
    }
    const plain = content.text?.replace(/\r\n?/g, '\n');
    const quote = ref.quote.replace(/\r\n?/g, '\n');
    const line = /^L(\d+)(?:-L?(\d+))?$/i.exec(ref.locator);
    const found =
      line && plain
        ? plain
            .split('\n')
            .slice(Number(line[1]) - 1, Number(line[2] ?? line[1]))
            .join('\n')
        : plain;
    if (!found?.includes(quote))
      unavailable('未能在所选材料及定位核对需求原文，请保留具体资料缺口。');
    result.push({
      ...ref,
      sourceName: material.originalName,
      sourceVersionNo: candidates.version_no,
    });
  }
  return result;
}
