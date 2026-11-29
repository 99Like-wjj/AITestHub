import {
  meSchema,
  workspacePreferenceReceiptSchema,
  type WorkspaceSendMode,
} from '../../../packages/contracts/src/identity';
import { api, ApiError } from './api';
import { currentIdentityOwner } from './identity-context';

type Preference =
  | { kind: 'project'; projectId: string }
  | { kind: 'sendMode'; sendMode: WorkspaceSendMode };

export async function saveWorkspacePreference(
  owner: string,
  value: Preference,
  version: number,
  latest: () => boolean,
) {
  const stillCurrent = () => currentIdentityOwner() === owner && latest();
  const save = (baseline: number) =>
    api(
      '/me/workspace-preferences',
      { method: 'PUT', body: { ...value, version: baseline } },
      workspacePreferenceReceiptSchema,
    );
  if (!stillCurrent()) return null;
  try {
    return await save(version);
  } catch (failure) {
    if (
      !(failure instanceof ApiError) ||
      failure.status !== 412 ||
      !stillCurrent()
    )
      throw failure;
    const current = await api('/me', {}, meSchema);
    if (current.user.id !== owner || !stillCurrent()) return null;
    return save(
      value.kind === 'project'
        ? current.workspacePreferences.projectVersion
        : current.workspacePreferences.sendModeVersion,
    );
  }
}
