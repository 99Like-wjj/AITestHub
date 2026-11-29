import type {
  AvailableModelV2,
  ModelSelectionV2,
} from '../../../packages/contracts/src/model-configuration-v2';

export type WorkspaceModelPreference = ModelSelectionV2 & {
  schemaVersion: 'ath.workspace-model-preference.v1';
  ownerId: string;
  effort: string | null;
};

export function restoreWorkspaceModelPreference(
  ownerId: string,
  models: AvailableModelV2[],
  previous: ModelSelectionV2 | null,
): WorkspaceModelPreference | null {
  if (!previous) return null;
  const model = models.find(
    (entry) =>
      entry.available &&
      entry.modelServiceId === previous.modelServiceId &&
      entry.modelEntryId === previous.modelEntryId,
  );
  return model
    ? chooseWorkspaceModel(ownerId, model, {
        schemaVersion: 'ath.workspace-model-preference.v1',
        ownerId,
        ...previous,
        effort: previous.effort ?? null,
      })
    : null;
}

export function chooseWorkspaceModel(
  ownerId: string,
  model: AvailableModelV2,
  previous: WorkspaceModelPreference | null,
): WorkspaceModelPreference {
  const retainedEffort =
    previous?.ownerId === ownerId &&
    previous.modelServiceId === model.modelServiceId &&
    previous.modelEntryId === model.modelEntryId &&
    previous.effort !== null &&
    model.effortValues.includes(previous.effort)
      ? previous.effort
      : null;
  return {
    schemaVersion: 'ath.workspace-model-preference.v1',
    ownerId,
    modelServiceId: model.modelServiceId,
    modelEntryId: model.modelEntryId,
    serviceRevision: model.serviceRevision,
    effort: retainedEffort,
  };
}
