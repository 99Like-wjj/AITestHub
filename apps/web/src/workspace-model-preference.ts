import { useCallback, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import {
  availableModelV2ListSchema,
  type AvailableModelV2,
  type ModelSelectionV2,
} from '../../../packages/contracts/src/model-configuration-v2';
import {
  workspaceModelSelectionStateSchema,
  type workspaceModelSelectionChangeSchema,
} from '../../../packages/contracts/src/workspace-model-selection';
import { api, ApiError, describeError } from './api';
import { currentIdentityOwner } from './identity-context';

type Change = z.infer<typeof workspaceModelSelectionChangeSchema>;
type Receipt = z.infer<typeof workspaceModelSelectionStateSchema>;
type View = {
  scope: string;
  models: AvailableModelV2[];
  receipt: Receipt;
};
const channelName = 'aitesthub:workspace-model-selection';

export function useWorkspaceModelSelection(owner: string, key: string) {
  const scope = owner + '/' + key;
  const path =
    '/me/workspace-drafts/' + encodeURIComponent(key) + '/model-selection';
  const active = useRef(scope);
  active.current = scope;
  const request = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const pending = useRef<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [failure, setFailure] = useState<{
    scope: string;
    text: string;
    change?: Change;
    effortUnavailable?: boolean;
  } | null>(null);
  const [queued, setQueued] = useState<{
    scope: string;
    selection: ModelSelectionV2;
  } | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const id = ++request.current;
      if (pending.current === scope) return;
      try {
        const options = {
          expectedDraftOwner: owner,
          ...(signal ? { signal } : {}),
        };
        const [catalog, receipt] = await Promise.all([
          api('/model-services', options, availableModelV2ListSchema),
          api(path, options, workspaceModelSelectionStateSchema),
        ]);
        if (
          signal?.aborted ||
          request.current !== id ||
          active.current !== scope ||
          currentIdentityOwner() !== owner
        )
          return;
        setView((previous) =>
          previous?.scope === scope &&
          previous.receipt.version > receipt.version
            ? previous
            : { scope, models: catalog.models, receipt },
        );
        setFailure((previous) =>
          previous?.scope === scope && previous.change ? previous : null,
        );
      } catch (error) {
        if (
          !signal?.aborted &&
          id === request.current &&
          active.current === scope
        ) {
          setFailure((previous) =>
            previous?.scope === scope && previous.change
              ? previous
              : { scope, text: describeError(error) },
          );
        }
      }
    },
    [owner, path, scope],
  );
  const refreshCurrent = useRef(load);
  refreshCurrent.current = load;

  useEffect(() => {
    const controller = new AbortController();
    setQueued(null);
    setFailure(null);
    void load(controller.signal);
    const refresh = () => {
      void load(controller.signal);
    };
    window.addEventListener('focus', refresh);
    const bus =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(channelName)
        : null;
    if (bus)
      bus.onmessage = (event) => {
        if (event.data === owner) refresh();
      };
    channel.current = bus;
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
      bus?.close();
      channel.current = null;
    };
  }, [load, owner]);

  const save = async (change: Change) => {
    if (
      pending.current !== null ||
      active.current !== scope ||
      currentIdentityOwner() !== owner
    )
      return;
    pending.current = scope;
    setSaving(scope);
    setFailure(null);
    ++request.current;
    try {
      const receipt = await api(
        path,
        {
          method: 'PUT',
          expectedDraftOwner: owner,
          body: change,
          keepalive: true,
        },
        workspaceModelSelectionStateSchema,
      );
      channel.current?.postMessage(owner);
      if (active.current === scope && currentIdentityOwner() === owner) {
        setQueued(null);
        setView((previous) =>
          previous?.scope === scope &&
          previous.receipt.version <= receipt.version
            ? { ...previous, receipt }
            : previous,
        );
      }
    } catch (error) {
      if (active.current === scope && currentIdentityOwner() === owner)
        setFailure({
          scope,
          text: describeError(error),
          change,
          effortUnavailable:
            error instanceof ApiError &&
            error.details?.workspaceModelEffortUnavailable === true,
        });
    } finally {
      pending.current = null;
      setSaving(null);
      if (currentIdentityOwner() === owner) void refreshCurrent.current();
    }
  };
  const current = view?.scope === scope ? view : null;
  const currentFailure = failure?.scope === scope ? failure : null;
  const isQueued = queued?.scope === scope;
  const stored = isQueued ? queued.selection : current?.receipt.selection;
  const models = current?.models ?? [];
  const invalidChoice = currentFailure?.effortUnavailable
    ? currentFailure.change
    : null;
  const identity = invalidChoice ?? stored;
  const model = models.find(
    (entry) =>
      entry.modelServiceId === identity?.modelServiceId &&
      entry.modelEntryId === identity?.modelEntryId,
  );
  const selection =
    stored && model && !isQueued
      ? { ...stored, serviceRevision: model.serviceRevision }
      : stored;
  return {
    models,
    selection: invalidChoice ?? selection,
    model,
    needsEffort: Boolean(
      invalidChoice ||
      (model && stored?.effort && !model.effortValues.includes(stored.effort)),
    ),
    error: currentFailure?.text,
    unresolvedHistory:
      !isQueued && current?.receipt.source === 'unresolvedHistory',
    ready: Boolean(current) && !currentFailure && saving === null,
    loading: !current && !currentFailure,
    saving: saving !== null,
    change(entry: AvailableModelV2, effort?: string | null) {
      return save({
        commandId: crypto.randomUUID(),
        modelServiceId: entry.modelServiceId,
        modelEntryId: entry.modelEntryId,
        serviceRevision: entry.serviceRevision,
        ...(effort === undefined ? {} : { effort }),
      });
    },
    retry() {
      if (currentFailure?.change) void save(currentFailure.change);
      else void load();
    },
    editQueued(selection: ModelSelectionV2) {
      setQueued({ scope, selection });
    },
  };
}
