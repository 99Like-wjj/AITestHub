import { executionRequirementBasisSchema } from '../../../contracts/src/domain.js';
import type { SqlExecutor } from '../../../persistence/src/database.js';
import { DomainError } from '../errors.js';

/** Resolve the authored basis of a selected, approved revision in a frozen plan or retest. */
export async function executionRequirementBasis(
  tx: SqlExecutor,
  projectId: string,
  versionId: string,
  caseId: string,
  revisionId: string,
  scenarioVersionId: string | null,
) {
  const {
    rows: [row],
  } = await tx.query<{
    requirement_id: string;
    authored_version_id: string;
    authored_version_no: number;
    effective_version_no: number;
  }>(
    `SELECT target.requirement_id,authored.id authored_version_id,authored.version_no authored_version_no,
      target.version_no effective_version_no
    FROM app.asset_revisions revision
    JOIN app.requirement_versions structural
      ON structural.project_id=revision.project_id AND structural.id=COALESCE(revision.requirement_version_id,$5::uuid)
    JOIN app.requirement_versions target
      ON target.project_id=structural.project_id AND target.requirement_id=structural.requirement_id AND target.id=$2
    JOIN app.requirement_versions authored
      ON authored.project_id=target.project_id AND authored.requirement_id=target.requirement_id
      AND authored.id=COALESCE(revision.basis_requirement_version_id,structural.id)
    WHERE revision.project_id=$1 AND revision.asset_id=$3 AND revision.id=$4`,
    [projectId, versionId, caseId, revisionId, scenarioVersionId],
  );
  if (!row)
    throw new DomainError(
      'PRECONDITIONS_MISSING',
      '用例修订与执行所选资料须属于同一个需求。',
      422,
    );
  return executionRequirementBasisSchema.parse({
    requirementId: row.requirement_id,
    effectiveVersionId: versionId,
    effectiveVersionNo: row.effective_version_no,
    authoredVersionId: row.authored_version_id,
    authoredVersionNo: row.authored_version_no,
    scenarioVersionId,
  });
}
