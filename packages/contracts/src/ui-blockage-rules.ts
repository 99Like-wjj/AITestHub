/** Shared by the platform and its generated, offline UI execution client. */
export const UI_BLOCKAGE_POLICY = 'prerequisite-defect.v1' as const;

export type UiBlockageSource =
  | { kind: 'sameResult'; assertionId: string; evidenceRefs: string[] }
  | {
      kind: 'resultRevision';
      resultId: string;
      revisionId: string;
      assertionId?: string | undefined;
      evidenceRefs: string[];
    }
  | { kind: 'finding'; problemId: string; evidenceRefs: string[] };

export interface UiBlockage {
  assertionId?: string | undefined;
  requiredDependency: string;
  unreachableAction: string;
  recoveryCondition?: string | undefined;
  sources: UiBlockageSource[];
}

interface ResultFacts {
  originalOutcome: string;
  actualObservations: string;
  sideEffectCertainty: string;
  evidenceRefs: string[];
  assertionResults?: { assertionId: string; outcome: string }[] | undefined;
  observations?:
    | {
        actual: string;
        assertionIds?: string[] | undefined;
        evidenceRefs?: string[] | undefined;
      }[]
    | undefined;
  stepObservations?: { outcome?: string | undefined }[] | undefined;
  blockages?: UiBlockage[] | undefined;
}

/** A reference is scoped to the observation that proves the upstream failure. */
export function supportsFailedSource(
  facts: ResultFacts,
  assertionId: string | undefined,
  refs: readonly string[],
): boolean {
  if (!refs.length || !refs.every((ref) => facts.evidenceRefs.includes(ref)))
    return false;
  if (assertionId === undefined)
    return (
      facts.originalOutcome === 'failed' &&
      !facts.assertionResults?.length &&
      !!facts.actualObservations.trim()
    );
  if (
    !facts.assertionResults?.some(
      (check) =>
        check.assertionId === assertionId && check.outcome === 'failed',
    )
  )
    return false;
  const evidence = new Set(
    facts.observations
      ?.filter(
        (observation) =>
          observation.actual.trim() &&
          observation.assertionIds?.includes(assertionId),
      )
      .flatMap((observation) => observation.evidenceRefs ?? []),
  );
  return refs.every((ref) => evidence.has(ref));
}

export function blockageError(
  policy: typeof UI_BLOCKAGE_POLICY | undefined,
  facts: ResultFacts,
  frozenIds: readonly string[],
): string | null {
  const entries = facts.blockages ?? [];
  const checks = facts.assertionResults ?? [];
  const blocked = checks
    .filter((check) => check.outcome === 'blocked')
    .map((check) => check.assertionId);
  if (
    !blocked.length &&
    facts.originalOutcome !== 'blocked' &&
    !facts.stepObservations?.some((step) => step.outcome === 'blocked')
  ) {
    return entries.length ? '阻塞依据须对应实际阻塞的目标。' : null;
  }
  if (!policy) return '该冻结范围没有前置缺陷阻塞口径，不能写入新的阻塞结论。';
  if (!entries.length || facts.sideEffectCertainty === 'unknown')
    return '阻塞须有可核实的前置缺陷来源，目标的未知操作须先核对。';
  if (
    facts.originalOutcome === 'passed' ||
    (checks.some((check) => check.outcome === 'failed') &&
      facts.originalOutcome !== 'failed')
  )
    return '用例结论与其已核实的失败或阻塞断言不符。';
  if (
    facts.originalOutcome === 'blocked' &&
    checks.some((check) => !['passed', 'blocked'].includes(check.outcome))
  )
    return '整例阻塞要求其余未满足断言均受必经缺陷阻塞。';
  if (
    frozenIds.length &&
    (checks.length !== frozenIds.length ||
      !frozenIds.every((id) =>
        checks.some((check) => check.assertionId === id),
      ))
  )
    return '须保留每个冻结断言的实际结论。';
  const targets: (string | undefined)[] = frozenIds.length
    ? blocked
    : facts.originalOutcome === 'blocked'
      ? [undefined]
      : [];
  if (
    targets.length !== entries.length ||
    !targets.every(
      (target) => entries.filter((e) => e.assertionId === target).length === 1,
    )
  )
    return '阻塞依据须逐一对应冻结的阻塞目标。';
  for (const entry of entries) {
    if (
      !entry.requiredDependency.trim() ||
      !entry.unreachableAction.trim() ||
      entry.recoveryCondition?.trim() === '' ||
      !entry.sources.length
    )
      return '阻塞须明确必经依据、被挡动作及上游来源。';
    for (const source of entry.sources) {
      if (
        !source.evidenceRefs.length ||
        new Set(source.evidenceRefs).size !== source.evidenceRefs.length
      )
        return '每个阻塞来源须有不重复的原始证据引用。';
      if (
        source.kind === 'sameResult' &&
        (source.assertionId === entry.assertionId ||
          !frozenIds.includes(source.assertionId) ||
          !supportsFailedSource(facts, source.assertionId, source.evidenceRefs))
      )
        return '本项上游须为另一有观察和原始证据的失败断言。';
    }
  }
  return null;
}
