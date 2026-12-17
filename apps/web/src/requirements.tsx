import { businessNumber, routeLocation, publicLink } from './business-numbers';
import { AppIcon } from './app-icon';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Dropdown,
  Modal,
  Skeleton,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  HistoryOutlined,
  LinkOutlined,
  DownloadOutlined,
  EyeOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import { idSchema } from '../../../packages/contracts/src/base';
import { EditorDrawer } from './editor-drawer';
import {
  materialSchema,
  requirementLifecycleSchema,
} from '../../../packages/contracts/src/domain';
import {
  requirementDetailSchema,
  requirementPageSchema,
  requirementPageQuerySchema,
  requirementMutationReceiptSchema,
  requirementEligibleParticipantsSchema,
  requirementParticipantSchema,
  requirementCollaborationStatusSchema,
} from '../../../packages/contracts/src/requirements';
import type {
  RequirementDetail,
  RequirementListItem,
} from '../../../packages/contracts/src/requirements';
import {
  api,
  ApiError,
  describeError,
  isClosedOperationReceipt,
  isUncertainMutationError,
} from './api';
import {
  identityCommandSettled,
  pendingIdentityCommands,
  resolveIdentityCommand,
  type IdentityCommandSettlement,
} from './identity-commands';
import { uiLayers } from './ui-layers';
import {
  PrivateFilePreviewContent,
  PrivateFilePreviewDownload,
  usePrivateFilePreview,
} from './private-file-preview';
import { PageHeading } from './page-heading';
import { formatBeijingTime } from './beijing-time';
import { currentIdentityOwner } from './identity-context';
import { requestNavigation } from './navigation-guard';
import { workspaceDrafts } from './workspace-drafts';
import { StatusTag } from './semantic-status';
import { canEditProjectRequirements } from './project-access';
import { FilterSearch, ResultListState, QueryPagination } from './result-list';
import { CommandDialog, useBusinessCommand } from './business-command';
import { downloadPrivateFile } from './file-channel';
import {
  purposeLabels,
  readabilityLabels,
  RequirementComposer,
} from './requirement-composer';
import type { Requirement } from './requirement-composer';
import type { Me, Project } from './types';
import {
  RequirementDeleteDialog,
  usePendingRequirementDeletions,
} from './requirement-delete';
import type { RequirementDeleteTarget } from './requirement-delete';

import './night-assets.css';

type Material = z.infer<typeof materialSchema>;
type Lifecycle = z.infer<typeof requirementLifecycleSchema>;
type EligibleParticipant = z.infer<typeof requirementParticipantSchema>;
export interface CaseScope {
  projectId: string;
  requirementId: string;
  requirementVersionId: string;
  title: string;
  versionNo: number;
  kind: 'UI' | 'API';
  historical?: boolean;
}
const statusLabel = (requirement: {
  lifecycle: Lifecycle;
  inactive: boolean;
}) =>
  requirement.lifecycle === 'archived'
    ? '已归档'
    : requirement.inactive
      ? '长期未活跃'
      : '进行中';

function RequirementStamp({ value }: { value: string }) {
  const full = formatBeijingTime(value, true);
  if (full === '—') return <>—</>;
  return (
    <time dateTime={value} title={full} aria-label={full}>
      {formatBeijingTime(value).replace('-', '/')}
    </time>
  );
}

function RequirementStatus({ row }: { row: RequirementListItem }) {
  const stage =
    row.lifecycle === 'archived'
      ? 'archived'
      : row.inactive
        ? 'inactive'
        : 'current';
  return (
    <span className="night-requirement-status" data-stage={stage}>
      {statusLabel(row)}
    </span>
  );
}

function MaterialPreview({
  material,
  onClose,
}: {
  material: Material | null;
  onClose: () => void;
}) {
  const preview = usePrivateFilePreview(material?.fileResourceId ?? null);
  return (
    <Modal
      open={material !== null}
      zIndex={uiLayers.evidence}
      title={material ? `预览：${material.originalName}` : '材料预览'}
      onCancel={onClose}
      footer={
        <Space>
          <Button onClick={onClose}>关闭预览</Button>
          <PrivateFilePreviewDownload state={preview} />
        </Space>
      }
      width={1100}
      destroyOnHidden
    >
      <PrivateFilePreviewContent state={preview} />
    </Modal>
  );
}

export function RequirementsPage({
  me,
  project,
  onOpenCases,
}: {
  me: Me;
  project: Project;
  onOpenCases: (scope: CaseScope) => void;
}) {
  const { message } = App.useApp();
  const [requirements, setRequirements] = useState<RequirementListItem[]>([]);
  const [panel, setPanel] = useState<'detail' | 'people' | 'history' | 'edit'>(
    'detail',
  );
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [participation, setParticipation] = useState<'all' | 'mine'>('all');
  const [status, setStatus] =
    useState<z.infer<typeof requirementPageQuerySchema>['status']>('all');
  const archived = status === 'archived';
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [highlighted, setHighlighted] = useState<string>();
  const projectRows = requirements.filter(
    (item) => item.projectId === project.id,
  );
  const currentRow =
    projectRows.find((item) => item.id === highlighted) ?? projectRows[0];
  const [overview, setOverview] = useState<RequirementDetail>();
  const [overviewError, setOverviewError] = useState<string>();
  useEffect(() => {
    setOverview(undefined);
    setOverviewError(undefined);
    if (!currentRow || currentRow.projectId !== project.id) return;
    const request = new AbortController();
    void api(
      '/projects/' + project.id + '/requirements/' + currentRow.id,
      { signal: request.signal },
      requirementDetailSchema,
    )
      .then((data) => {
        if (request.signal.aborted) return;
        if (
          data.requirement.id !== currentRow.id ||
          data.requirement.projectId !== project.id
        )
          throw Error('需求范围已变化，请刷新。');
        setOverview(data);
      })
      .catch((e: unknown) => {
        if (!request.signal.aborted) setOverviewError(describeError(e));
      });
    return () => request.abort();
  }, [project.id, currentRow]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RequirementDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string>();
  const [archiveFeedback, setArchiveFeedback] = useState<{
    archived: boolean;
    refreshed: boolean;
  }>();
  const [archiveUncertain, setArchiveUncertain] = useState<string[]>([]);
  const selection = useRef(selectedId);
  selection.current = selectedId;
  const reloadList = useRef(load);
  reloadList.current = load;
  const [requirementFeedback, setRequirementFeedback] = useState<{
    id: string;
    text: string;
    retry?: true;
    area: 'participants' | 'materials';
  }>();
  const [historicalVersionId, setHistoricalVersionId] = useState<string>();

  const [preview, setPreview] = useState<Material | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerRequirement, setComposerRequirement] = useState<{
    requirement: Requirement;
    currentVersion: RequirementDetail['currentVersion'];
  }>();
  const [members, setMembers] = useState<EligibleParticipant[]>([]);
  const [collaborationBase, setCollaborationBase] = useState<{
    id: string;
    rowVersion: number;
    userIds: string[];
    lifecycle: Lifecycle;
  } | null>(null);
  const [draftParticipants, setDraftParticipants] = useState<string[]>([]);
  const collaborationDirty = Boolean(
    collaborationBase &&
    JSON.stringify([...draftParticipants].sort()) !==
      JSON.stringify([...collaborationBase.userIds].sort()),
  );
  const collaboration = useBusinessCommand(
    selectedId && collaborationBase?.id === selectedId
      ? `${project.id}:${selectedId}:${collaborationBase.rowVersion}`
      : null,
  );
  const dirtyRef = useRef(collaborationDirty),
    uncertainRef = useRef(collaboration.uncertain),
    baseRef = useRef(collaborationBase);
  dirtyRef.current = collaborationDirty;
  uncertainRef.current = collaboration.uncertain;
  baseRef.current = collaborationBase;
  const [mutating, setMutating] = useState(false);
  const listEpoch = useRef(0);
  const detailEpoch = useRef(0);
  const tester = project.roles.includes('tester');
  const canEdit = canEditProjectRequirements(project);
  const pendingDeletions = usePendingRequirementDeletions(
    me.user.id,
    project.id,
  );
  const [deletionTarget, setDeletionTarget] =
    useState<RequirementDeleteTarget | null>(null);
  const deletionContext = `${me.user.id}:${project.id}:${tester}`;
  const deletionContextRef = useRef(deletionContext);
  deletionContextRef.current = deletionContext;
  const deletionPendingForSelected = pendingDeletions.records.some(
    (item) => item.requirementId === selectedId,
  );
  const deletionBlocked =
    collaborationDirty ||
    collaboration.pending ||
    collaboration.uncertain ||
    mutating ||
    composerOpen ||
    Boolean(pendingDeletions.error);
  useEffect(() => setDeletionTarget(null), [me.user.id, project.id, tester]);
  const selectedVersion = historicalVersionId
    ? detail?.versions.find((version) => version.id === historicalVersionId)
    : detail?.currentVersion;
  function closeDetail() {
    setSelectedId(null);
    setHistoricalVersionId(undefined);
    setDetail(null);
    setCollaborationBase(null);
  }
  const pendingFor = (id: string) =>
    pendingDeletions.records.some((record) => record.requirementId === id);
  const shownDetail =
    detail?.requirement.projectId === project.id &&
    detail.requirement.id === selectedId
      ? detail
      : null;
  useEffect(() => {
    if (panel !== 'edit' || !shownDetail || detailLoading) return;
    setPanel('detail');
    if (
      canEdit &&
      shownDetail.requirement.lifecycle !== 'archived' &&
      !deletionPendingForSelected &&
      !mutating
    ) {
      setComposerRequirement({
        requirement: shownDetail.requirement,
        currentVersion: shownDetail.currentVersion,
      });
      setComposerOpen(true);
      closeDetail();
    }
  }, [
    panel,
    shownDetail,
    detailLoading,
    canEdit,
    deletionPendingForSelected,
    mutating,
  ]);

  async function load(signal?: AbortSignal, afterWrite = false) {
    const epoch = ++listEpoch.current;
    setLoading(true);
    try {
      const response = await api(
        `/projects/${project.id}/requirements/page?${new URLSearchParams({ archived: String(archived), page: String(page), pageSize: String(pageSize), participation, status, search: appliedSearch })}`,
        signal ? { signal } : {},
        requirementPageSchema,
      );
      if (!signal?.aborted && epoch === listEpoch.current) {
        setRequirements(response.requirements);
        setTotal(response.total);
        if (
          response.total > 0 &&
          response.page > Math.ceil(response.total / response.pageSize)
        )
          setPage(Math.max(1, Math.ceil(response.total / response.pageSize)));
        setError(undefined);
        return true;
      }
    } catch (err) {
      if (!signal?.aborted && epoch === listEpoch.current) {
        if (!afterWrite) {
          setRequirements([]);
          setTotal(0);
          setError(describeError(err));
        }
      }
    } finally {
      if (!signal?.aborted && epoch === listEpoch.current) setLoading(false);
    }
    return false;
  }
  async function loadDetail(
    id: string,
    pinnedVersionId = historicalVersionId,
    signal?: AbortSignal,
    afterWrite = false,
  ) {
    const epoch = ++detailEpoch.current;
    setDetailLoading(true);
    setDetailError(undefined);
    try {
      const [response, eligible] = await Promise.all([
        api(
          `/projects/${project.id}/requirements/${id}`,
          signal ? { signal } : {},
          requirementDetailSchema,
        ),
        panel !== 'people' || pinnedVersionId
          ? undefined
          : api(
              `/projects/${project.id}/requirements/eligible-participants`,
              signal ? { signal } : {},
              requirementEligibleParticipantsSchema,
            ),
      ]);
      if (!signal?.aborted && epoch === detailEpoch.current) {
        if (
          response.requirement.id !== id ||
          response.requirement.projectId !== project.id
        )
          throw Error('需求范围已变化，请刷新。');
        setDetail(response);
        setMembers(eligible?.users ?? []);
        const pinned = response.versions.find(
          (version) => version.id === pinnedVersionId,
        );
        if (pinnedVersionId && !pinned)
          setDetailError('未找到此链接指向的需求资料快照。');
        if (
          panel === 'people' &&
          (baseRef.current?.id !== id ||
            (!dirtyRef.current && !uncertainRef.current))
        )
          syncCollaboration(response);
        return !pinnedVersionId || Boolean(pinned);
      }
    } catch (err) {
      if (!signal?.aborted && epoch === detailEpoch.current) {
        if (!afterWrite) {
          setDetail(null);
          setDetailError(describeError(err));
        }
      }
    } finally {
      if (!signal?.aborted && epoch === detailEpoch.current)
        setDetailLoading(false);
    }
    return false;
  }
  useEffect(() => {
    setSelectedId(null);
    setHighlighted(undefined);
    setHistoricalVersionId(undefined);
    setPanel('detail');
    setDetail(null);
    setPreview(null);
    setComposerOpen(false);
    setCollaborationBase(null);
    setError(undefined);
    setArchiveFeedback(undefined);
    setArchiveUncertain([]);
    setRequirementFeedback(undefined);
    setRequirements([]);
    setTotal(0);
    setPage(1);
  }, [project.id]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedSearch(search.trim());
      setPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [
    project.id,
    archived,
    participation,
    status,
    appliedSearch,
    page,
    pageSize,
  ]);
  useEffect(() => {
    if (!selectedId) {
      detailEpoch.current += 1;
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    setDetail(null);

    void loadDetail(selectedId, historicalVersionId, controller.signal);
    return () => controller.abort();
  }, [selectedId, historicalVersionId, project.id, panel]);
  useEffect(() => {
    function followLink() {
      const [page, search] = routeLocation.hash.split('?');
      if (page !== '#requirements') return;
      const query = new URLSearchParams(search);
      if (query.get('projectId') !== project.id) return;
      const selected = idSchema.safeParse(query.get('requirementId'));
      if (selected.success) {
        setPanel('detail');
        setHistoricalVersionId(
          idSchema.safeParse(query.get('requirementVersionId')).data,
        );
        setSelectedId(selected.data);
      }
    }
    followLink();
    window.addEventListener('hashchange', followLink);
    return () => window.removeEventListener('hashchange', followLink);
  }, [project.id]);

  function clearResultFilters() {
    setSearch('');
    setAppliedSearch('');
    setStatus('all');
    setPage(1);
  }
  function openCurrent(id: string, next: typeof panel = 'detail') {
    setPanel(next);
    setHighlighted(id);
    setArchiveFeedback(undefined);
    const url = new URLSearchParams(routeLocation.hash.split('?')[1]);
    if (project && url.has('requirementVersionId')) {
      url.delete('requirementVersionId');
      url.set('projectId', project.id);
      url.set('requirementId', id);
      routeLocation.replaceState(null, '', `#requirements?${url}`);
    }
    setHistoricalVersionId(undefined);
    setSelectedId(id);
  }
  async function saved(id: string, versionNo?: number) {
    const refreshed = await load(undefined, Boolean(versionNo));
    if (selectedId !== id || historicalVersionId) openCurrent(id);
    else {
      const detailRefreshed = await loadDetail(
        id,
        undefined,
        undefined,
        Boolean(versionNo),
      );
      if (versionNo) {
        setRequirementFeedback({
          id,
          text:
            refreshed && detailRefreshed
              ? `资料已更新至 v${versionNo}`
              : '资料已保存，页面暂未刷新。',
          ...(!refreshed || !detailRefreshed ? { retry: true } : {}),
          area: 'materials',
        });
      }
    }
  }
  async function refreshSelected() {
    const listRefreshed = await load(undefined, true);
    const detailRefreshed =
      selectedId && (await loadDetail(selectedId, undefined, undefined, true));
    return Boolean(listRefreshed && detailRefreshed);
  }
  function syncCollaboration(value: RequirementDetail) {
    const ids = value.participants.map((person) => person.id);
    setCollaborationBase({
      id: value.requirement.id,
      rowVersion: value.requirement.rowVersion,
      userIds: ids,
      lifecycle: value.requirement.lifecycle,
    });
    setDraftParticipants(ids);
  }
  async function saveCollaboration() {
    if (
      !project ||
      !detail ||
      !collaborationBase ||
      detail.requirement.id !== collaborationBase.id ||
      deletionPendingForSelected ||
      !collaborationDirty
    )
      return;
    const input = {
      rowVersion: collaborationBase.rowVersion,
      userIds: draftParticipants,
      lifecycle: collaborationBase.lifecycle,
    };
    setRequirementFeedback(undefined);
    const saved = await collaboration.run((commandId) =>
      api(
        `/projects/${project.id}/requirements/${detail.requirement.id}/collaboration`,
        { method: 'PUT', body: { commandId, ...input } },
        requirementMutationReceiptSchema,
      ),
    );
    if (saved) {
      setCollaborationBase({
        id: detail.requirement.id,
        rowVersion: saved.rowVersion,
        userIds: input.userIds,
        lifecycle: input.lifecycle,
      });
      const refreshed = await refreshSelected();
      setRequirementFeedback({
        id: detail.requirement.id,
        text: refreshed
          ? `参与名单已保存 · ${input.userIds.length} 人`
          : '参与名单已保存，页面暂未刷新。',
        ...(!refreshed ? { retry: true } : {}),
        area: 'participants',
      });
    }
  }
  async function recoverCollaboration() {
    if (!selectedId) return;
    const commandId = collaboration.commandId;
    const epoch = detailEpoch.current;
    const settleBrowserRecord = () => {
      const record = pendingIdentityCommands(me.user.id).find(
        (item) =>
          item.operation === 'requirements.collaboration' &&
          item.projectId === project.id &&
          item.targetId === selectedId &&
          item.commandId === commandId,
      );
      if (record) resolveIdentityCommand(record);
    };
    try {
      const value = await api(
        `/projects/${project.id}/requirements/${selectedId}/collaboration-receipts/${encodeURIComponent(commandId)}`,
        {},
        requirementCollaborationStatusSchema,
      );
      if (value.commandId !== commandId || epoch !== detailEpoch.current)
        return;
      if (value.status === 'completed' && value.response) {
        settleBrowserRecord();
        collaboration.confirmRecoveredReceipt();
        setCollaborationBase((current) =>
          current
            ? {
                ...current,
                rowVersion: value.response!.rowVersion,
                userIds: draftParticipants,
                lifecycle: current.lifecycle,
              }
            : current,
        );
        const refreshed = await refreshSelected();
        setRequirementFeedback({
          id: selectedId,
          text: refreshed ? '参与名单已保存' : '参与名单已保存，页面暂未刷新。',
          ...(!refreshed ? { retry: true } : {}),
          area: 'participants',
        });
      } else if (value.status === 'failed') {
        settleBrowserRecord();
        collaboration.closeRecoveredReceipt(commandId);
      } else
        collaboration.setError('原保存仍未结束，保持原标识查询，不重复提交。');
    } catch (failure) {
      if (epoch !== detailEpoch.current) return;
      if (isClosedOperationReceipt(failure)) {
        settleBrowserRecord();
        collaboration.closeRecoveredReceipt(commandId);
        return;
      }
      collaboration.setError(
        failure instanceof ApiError && failure.status === 404
          ? '暂未查到原回执。可在顶部「待核对操作」结束本次核对。'
          : describeError(failure),
      );
    }
  }
  useEffect(() => {
    const settle = ({ detail }: CustomEvent<IdentityCommandSettlement>) => {
      const { record } = detail;
      if (
        record.userId !== me.user.id ||
        record.operation !== 'requirements.collaboration' ||
        record.projectId !== project.id ||
        record.targetId !== selectedId ||
        record.commandId !== collaboration.commandId
      )
        return;
      if (detail.outcome === 'closed')
        collaboration.closeRecoveredReceipt(record.commandId);
      if (detail.outcome === 'collaborationCompleted')
        void recoverCollaboration();
    };
    window.addEventListener(identityCommandSettled, settle);
    return () => window.removeEventListener(identityCommandSettled, settle);
  }, [me.user.id, project.id, selectedId, collaboration.commandId]);
  async function archiveRequirement(
    target: Requirement | undefined = detail?.requirement,
  ) {
    if (
      !tester ||
      !target ||
      target.projectId !== project.id ||
      pendingFor(target.id) ||
      collaborationDirty ||
      collaboration.pending ||
      collaboration.uncertain ||
      mutating ||
      archiveUncertain.includes(target.id)
    )
      return;
    const origin = deletionContext;
    const nextArchived = !target.archivedAt;
    setMutating(true);
    setDetailError(undefined);
    setArchiveFeedback(undefined);
    try {
      await api(
        `/projects/${project.id}/requirements/${target.id}/archive`,
        {
          method: 'PUT',
          body: {
            commandId: crypto.randomUUID(),
            rowVersion: target.rowVersion,
            archived: nextArchived,
          },
        },
        requirementMutationReceiptSchema,
      );
      if (deletionContextRef.current !== origin) return;
      const refreshed = await reloadList.current(undefined, true);
      if (deletionContextRef.current !== origin) return;
      if (
        selection.current !== target.id ||
        dirtyRef.current ||
        uncertainRef.current
      ) {
        if (!refreshed) void message.warning('归档状态已更新，列表暂未刷新。');
        return;
      }
      setArchiveFeedback({ archived: nextArchived, refreshed });
      if (nextArchived !== archived) {
        setSelectedId(null);
        setDetail(null);
        setCollaborationBase(null);
        const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
        if (query.get('requirementId') === target.id) {
          query.delete('requirementId');
          query.delete('requirementVersionId');
          routeLocation.replaceState(null, '', `#requirements?${query}`);
        }
      } else {
        await loadDetail(target.id);
      }
    } catch (err) {
      if (deletionContextRef.current !== origin) return;
      if (isUncertainMutationError(err))
        setArchiveUncertain((old) => [...new Set([...old, target.id])]);
      else if (selection.current === target.id)
        setDetailError(describeError(err));
      else void message.error(describeError(err));
    } finally {
      setMutating(false);
    }
  }
  function writeFeedback(area: 'participants' | 'materials') {
    if (
      requirementFeedback?.id !== selectedId ||
      requirementFeedback.area !== area
    )
      return null;
    return (
      <Space wrap>
        <span role="status">{requirementFeedback.text}</span>
        {requirementFeedback.retry && (
          <Button
            size="small"
            type="link"
            onClick={() =>
              void refreshSelected().then((read) => {
                if (read) setRequirementFeedback(undefined);
              })
            }
          >
            刷新页面数据
          </Button>
        )}
      </Space>
    );
  }
  function cases(
    requirement: Requirement,
    version: { id: string; versionNo: number },
    kind: 'UI' | 'API',
    historical = false,
  ) {
    onOpenCases({
      projectId: requirement.projectId,
      requirementId: requirement.id,
      requirementVersionId: version.id,
      title: requirement.title,
      versionNo: version.versionNo,
      kind,
      ...(historical && { historical: true }),
    });
  }

  function discuss(row: RequirementListItem) {
    if (
      row.lifecycle === 'archived' ||
      row.projectId !== project.id ||
      currentIdentityOwner() !== me.user.id
    )
      return;
    requestNavigation(() => {
      if (currentIdentityOwner() !== me.user.id) return;
      const draft = 'new:detached:' + crypto.randomUUID();
      const drafts = workspaceDrafts(me.user.id);
      if (drafts.has(draft)) return;
      drafts.set(draft, {
        content: '',
        operationTarget: { projectId: row.projectId, requirementId: row.id },
        references: [
          {
            id: crypto.randomUUID(),
            label: row.title,
            note: '需求资料 · v' + row.latestVersionNo,
            reference: {
              kind: 'requirementVersion',
              requirementVersionId: row.latestVersionId,
              dataScope: 'authorizedRelevantTestData',
            },
          },
        ],
      });
      routeLocation.hash =
        'workspace?' +
        new URLSearchParams({ projectId: row.projectId, draft }).toString();
    });
  }
  const archiveTarget =
    detail && detail.requirement.id === deletionTarget?.requirementId
      ? detail.requirement
      : projectRows.find((item) => item.id === deletionTarget?.requirementId);
  const selectedOverview =
    overview?.requirement.id === currentRow?.id &&
    overview?.requirement.projectId === project.id
      ? overview
      : undefined;
  const statuses: readonly [typeof status, string][] = [
    ['all', '当前需求'],
    ['inProgress', '进行中'],
    ['inactive', '长期未活跃'],
    ['archived', '已归档'],
  ];
  return (
    <>
      <section className="requirements-page">
        <PageHeading
          primaryLayout
          title="需求管理"
          description={'当前项目 · ' + project.name}
          actions={
            <>
              <Button
                icon={<AppIcon name="user" />}
                aria-pressed={participation === 'mine'}
                onClick={() => {
                  setParticipation(participation === 'mine' ? 'all' : 'mine');
                  setPage(1);
                }}
              >
                {participation === 'mine' ? '我参与的' : '全部需求'}
              </Button>
              {canEdit && (
                <Button
                  className="btn primary"
                  type="primary"
                  icon={<AppIcon name="plus" />}
                  onClick={() => {
                    setComposerRequirement(undefined);
                    setComposerOpen(true);
                  }}
                >
                  新增需求
                </Button>
              )}
            </>
          }
        />
        {archiveFeedback && (
          <Space wrap className="section-alert">
            <span role="status">
              {archiveFeedback.refreshed
                ? archiveFeedback.archived
                  ? '已归档'
                  : '已恢复至当前需求'
                : '操作已保存，列表暂未刷新。'}
            </span>
            {archiveFeedback.refreshed && archiveFeedback.archived ? (
              <Button
                type="link"
                onClick={() => {
                  setStatus('archived');
                  setPage(1);
                  setArchiveFeedback(undefined);
                }}
              >
                查看已归档
              </Button>
            ) : (
              !archiveFeedback.refreshed && (
                <Button
                  type="link"
                  onClick={() =>
                    void load(undefined, true).then((read) => {
                      if (read)
                        setArchiveFeedback({
                          ...archiveFeedback,
                          refreshed: true,
                        });
                    })
                  }
                >
                  刷新列表
                </Button>
              )
            )}
          </Space>
        )}
        {tester && pendingDeletions.error && (
          <Alert
            type="warning"
            showIcon
            className="section-alert"
            title={pendingDeletions.error}
          />
        )}
        {tester && pendingDeletions.records.length > 0 && (
          <div className="notice amber mb">
            <p>
              原需求删除提交待核对。即使原需求行已消失，仍可按原标识只读查询。
            </p>
            {pendingDeletions.records.map((record) => (
              <div className="row wrap mt" key={record.commandId}>
                <span className="grow caption mono">
                  需求 {businessNumber(record.requirementId)} · 原提交{' '}
                  {businessNumber(record.commandId)}
                </span>
                <Button
                  className="btn small"
                  size="small"
                  disabled={collaboration.pending || mutating}
                  onClick={() =>
                    setDeletionTarget({
                      requirementId: record.requirementId,
                      session: crypto.randomUUID(),
                      recovery: record,
                    })
                  }
                >
                  查询原删除回执
                </Button>
              </div>
            ))}
          </div>
        )}

        {archiveUncertain.length > 0 && !selectedId && (
          <Alert
            type="warning"
            title="归档操作的结果待核对。"
            action={
              <Button onClick={() => openCurrent(archiveUncertain[0]!)}>
                查看需求并刷新状态
              </Button>
            }
          />
        )}
        <div className="night-requirements">
          <div className="night-asset-filters">
            <div className="segmented" role="group" aria-label="需求状态">
              {statuses.map(([key, label]) => (
                <button
                  key={key}
                  className={status === key ? 'tab active' : 'tab'}
                  type="button"
                  aria-pressed={status === key}
                  onClick={() => {
                    setStatus(key);
                    setPage(1);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <FilterSearch
              label="搜索需求"
              placeholder="搜索需求名称、编号或参与人"
              value={search}
              onChange={setSearch}
            />
          </div>
          <div className="night-requirements-split">
            <aside className="night-requirements-rail" aria-label="需求目录">
              <div className="night-asset-heading">
                <h2>需求目录</h2>
                <span className="night-requirement-count">{total} 项</span>
              </div>
              <div className="night-requirement-list">
                {loading ? (
                  <Skeleton active />
                ) : (
                  projectRows.map((row) => (
                    <div
                      className="night-requirement-item"
                      key={row.id}
                      data-selected={row.id === currentRow?.id}
                    >
                      <button
                        type="button"
                        className="night-requirement-select"
                        aria-current={row.id === currentRow?.id}
                        onClick={() => setHighlighted(row.id)}
                      >
                        <span className="night-card-top">
                          <span className="night-card-identity">
                            <span
                              className="night-card-number"
                              title={
                                row.businessNumber ?? businessNumber(row.id)
                              }
                            >
                              {row.businessNumber ?? businessNumber(row.id)}
                            </span>
                            <span className="night-card-version">
                              · v{row.latestVersionNo}
                            </span>
                          </span>
                          <RequirementStatus row={row} />
                        </span>
                        <strong title={row.title}>{row.title}</strong>
                        <span className="night-card-meta">
                          <span className="night-card-people">
                            {row.participantPreview
                              .slice(0, 2)
                              .map((person) => (
                                <span
                                  key={person.id}
                                  className="night-requirement-avatar"
                                  title={
                                    person.displayName + ' · ' + person.account
                                  }
                                  aria-label={
                                    person.displayName + ' · ' + person.account
                                  }
                                >
                                  {Array.from(
                                    person.displayName || person.account,
                                  ).at(-1)}
                                </span>
                              ))}
                            <span>{row.participantCount} 人</span>
                          </span>
                          <RequirementStamp value={row.businessUpdatedAt} />
                        </span>
                      </button>
                      <Dropdown
                        trigger={['click']}
                        classNames={{ root: 'compact-action-menu' }}
                        menu={{
                          items: [
                            { key: 'open', label: '查看需求详情' },
                            { key: 'history', label: '版本历史' },
                            ...(canEdit && row.lifecycle !== 'archived'
                              ? [
                                  {
                                    key: 'edit',
                                    label: '更新需求资料',
                                    disabled: mutating || pendingFor(row.id),
                                  },
                                ]
                              : []),
                            { key: 'people', label: '管理参与人' },
                            ...(tester
                              ? [
                                  {
                                    key: 'archive',
                                    label: row.archivedAt
                                      ? '恢复至当前需求'
                                      : '归档需求',
                                    disabled:
                                      deletionBlocked ||
                                      pendingFor(row.id) ||
                                      archiveUncertain.includes(row.id),
                                  },
                                  {
                                    key: 'delete',
                                    label: '永久删除',
                                    danger: true,
                                    disabled:
                                      deletionBlocked ||
                                      pendingFor(row.id) ||
                                      archiveUncertain.includes(row.id),
                                  },
                                ]
                              : []),
                            { key: 'ui', label: '查看 UI 用例' },
                            { key: 'api', label: '查看接口用例' },
                            { key: 'issues', label: '查看缺陷' },
                          ],
                          onClick: ({ key }) => {
                            if (key === 'ui' || key === 'api')
                              cases(
                                row,
                                {
                                  id: row.latestVersionId,
                                  versionNo: row.latestVersionNo,
                                },
                                key === 'ui' ? 'UI' : 'API',
                              );
                            else if (key === 'issues')
                              routeLocation.hash =
                                'issues?projectId=' +
                                project.id +
                                '&requirementId=' +
                                row.id;
                            else if (key === 'delete' && tester) {
                              setHighlighted(row.id);
                              setDeletionTarget({
                                requirementId: row.id,
                                name: row.title,
                                session: crypto.randomUUID(),
                              });
                            } else if (key === 'archive' && tester)
                              void archiveRequirement(row);
                            else
                              openCurrent(
                                row.id,
                                key === 'people' ||
                                  key === 'history' ||
                                  key === 'edit'
                                  ? key
                                  : 'detail',
                              );
                          },
                        }}
                      >
                        <Button
                          aria-label={'需求操作 · ' + row.title}
                          size="small"
                          type="text"
                          icon={<AppIcon name="more" />}
                        />
                      </Dropdown>
                    </div>
                  ))
                )}
              </div>
              {!error && (
                <QueryPagination
                  page={page}
                  pageSize={pageSize}
                  total={total}
                  unit="个需求"
                  onChange={(next, size) => {
                    setPage(next);
                    setPageSize(size);
                    setHighlighted(undefined);
                    document
                      .querySelector('.night-requirement-list')
                      ?.scrollTo(0, 0);
                  }}
                />
              )}
            </aside>
            <article className="night-requirement-overview">
              {loading ? (
                <Skeleton active />
              ) : error ? (
                <Alert
                  type="error"
                  title={error}
                  action={<Button onClick={() => void load()}>重新读取</Button>}
                />
              ) : !currentRow ? (
                <ResultListState
                  state="empty"
                  title="没有匹配的需求"
                  description="可以调整状态、参与范围或搜索条件。"
                  action={
                    <Button
                      onClick={() => {
                        clearResultFilters();
                        setParticipation('all');
                      }}
                    >
                      重置筛选
                    </Button>
                  }
                />
              ) : (
                <>
                  <div className="night-asset-heading night-requirement-heading">
                    <div className="night-header-state">
                      <span
                        title={
                          currentRow.businessNumber ??
                          businessNumber(currentRow.id)
                        }
                        className="night-requirement-code"
                      >
                        {currentRow.businessNumber ??
                          businessNumber(currentRow.id)}
                      </span>
                      <RequirementStatus row={currentRow} />
                    </div>
                    <Space size={6}>
                      <Button
                        size="small"
                        type="link"
                        icon={<HistoryOutlined />}
                        onClick={() => openCurrent(currentRow.id, 'history')}
                      >
                        版本历史
                      </Button>
                      <Button
                        size="small"
                        type="text"
                        aria-label="查看需求"
                        title="查看需求详情及管理操作"
                        icon={<AppIcon name="more" />}
                        onClick={() => openCurrent(currentRow.id)}
                      />
                    </Space>
                  </div>
                  <h2 title={currentRow.title}>{currentRow.title}</h2>
                  <div className="night-requirement-meta">
                    <span>
                      <AppIcon name="clock" />
                      <RequirementStamp value={currentRow.businessUpdatedAt} />
                    </span>
                    <span>资料版本 v{currentRow.latestVersionNo}</span>
                    <span>
                      <AppIcon name="team" />
                      {selectedOverview?.participants
                        .map((person) => person.displayName)
                        .join('、') || currentRow.participantCount + ' 人参与'}
                    </span>
                    <Button
                      type="link"
                      size="small"
                      onClick={() => openCurrent(currentRow.id, 'people')}
                    >
                      管理参与人
                    </Button>
                  </div>
                  <div className="night-asset-links">
                    <Button
                      icon={<AppIcon name="check" />}
                      title={currentRow.uiCaseCount + ' 条 UI 用例'}
                      onClick={() =>
                        cases(
                          currentRow,
                          {
                            id: currentRow.latestVersionId,
                            versionNo: currentRow.latestVersionNo,
                          },
                          'UI',
                        )
                      }
                    >
                      查看 UI 用例
                    </Button>
                    <Button
                      icon={<AppIcon name="api" />}
                      title={currentRow.apiCaseCount + ' 条接口用例'}
                      onClick={() =>
                        cases(
                          currentRow,
                          {
                            id: currentRow.latestVersionId,
                            versionNo: currentRow.latestVersionNo,
                          },
                          'API',
                        )
                      }
                    >
                      查看接口用例
                    </Button>
                    <Button
                      icon={<AppIcon name="bug" />}
                      href={publicLink(
                        '#issues?projectId=' +
                          project.id +
                          '&requirementId=' +
                          currentRow.id,
                      )}
                    >
                      查看缺陷
                    </Button>
                    {currentRow.lifecycle !== 'archived' && (
                      <Button
                        icon={<AppIcon name="spark" />}
                        onClick={() => discuss(currentRow)}
                      >
                        在工作台讨论
                      </Button>
                    )}
                  </div>
                  {overviewError ? (
                    <Alert type="error" title={overviewError} />
                  ) : !selectedOverview ? (
                    <Skeleton active />
                  ) : (
                    <>
                      <div className="night-asset-heading night-material-heading">
                        <h3>
                          需求资料 · v
                          {selectedOverview.currentVersion.versionNo}
                        </h3>
                        {canEdit &&
                          selectedOverview.requirement.lifecycle !==
                            'archived' && (
                            <Button
                              size="small"
                              type="link"
                              icon={<AppIcon name="edit" />}
                              disabled={
                                mutating ||
                                pendingDeletions.records.some(
                                  (r) => r.requirementId === currentRow.id,
                                )
                              }
                              onClick={() => {
                                setComposerRequirement({
                                  requirement: selectedOverview.requirement,
                                  currentVersion:
                                    selectedOverview.currentVersion,
                                });
                                setComposerOpen(true);
                              }}
                            >
                              更新需求资料
                            </Button>
                          )}
                      </div>
                      {selectedOverview.currentVersion.summary && (
                        <p className="night-material-summary">
                          {selectedOverview.currentVersion.summary}
                        </p>
                      )}
                      {selectedOverview.currentVersion.materials.map((m) => (
                        <div key={m.id} className="night-material">
                          <span className="night-material-mark">
                            {m.sourceLink ? (
                              <LinkOutlined />
                            ) : (
                              <AppIcon name="file" />
                            )}
                          </span>
                          <div className="night-material-label">
                            <strong>{m.originalName}</strong>
                            <small>
                              {purposeLabels[m.purpose]} ·{' '}
                              {readabilityLabels[m.readability]}
                            </small>
                          </div>
                          {m.sourceLink ? (
                            <a
                              href={m.sourceLink}
                              rel="noreferrer"
                              target="_blank"
                            >
                              查看来源链接
                            </a>
                          ) : m.fileResourceId ? (
                            <Space>
                              <Button
                                type="link"
                                size="small"
                                onClick={() => setPreview(m)}
                              >
                                预览
                              </Button>
                              <Button
                                type="text"
                                aria-label={'下载原件 · ' + m.originalName}
                                icon={<DownloadOutlined />}
                                onClick={() => {
                                  if (m.fileResourceId)
                                    void downloadPrivateFile(
                                      m.fileResourceId,
                                      m.originalName,
                                    ).catch((failure: unknown) =>
                                      message.error(describeError(failure)),
                                    );
                                }}
                              />
                            </Space>
                          ) : (
                            <span>当前材料不可用</span>
                          )}
                        </div>
                      ))}
                      <details className="caption technical-details">
                        <summary>版本校验信息</summary>
                        <code>
                          {selectedOverview.currentVersion.materialSetDigest}
                        </code>
                      </details>
                    </>
                  )}
                </>
              )}
            </article>
          </div>
        </div>
      </section>
      <CommandDialog
        drawer
        title={
          '管理参与人' +
          (shownDetail ? ' · ' + shownDetail.requirement.title : '')
        }
        open={selectedId !== null && panel === 'people'}
        onClose={closeDetail}
        width={590}
        zIndex={uiLayers.detail}
        command={collaboration}
        dirty={collaborationDirty}
        onSave={() => void saveCollaboration()}
        saveLabel="保存参与名单"
        busy={detailLoading || mutating}
        allowSave={Boolean(
          shownDetail &&
          !historicalVersionId &&
          !deletionPendingForSelected &&
          collaborationDirty,
        )}
      >
        {detailLoading && <Skeleton active />}
        {detailError && <Alert type="error" showIcon title={detailError} />}
        {panel === 'people' && shownDetail && detail && (
          <>
            {collaboration.uncertain && (
              <Button
                className="btn"
                onClick={() => void recoverCollaboration()}
              >
                核对原保存回执
              </Button>
            )}
            {collaborationBase &&
              detail.requirement.rowVersion !==
                collaborationBase.rowVersion && (
                <Alert
                  type="warning"
                  className="section-alert"
                  title="服务器资料已有更新，本地修改已保留"
                  description={
                    <>
                      <p>
                        服务器：{statusLabel(detail.requirement)}
                        ；参与人：
                        {detail.participants
                          .map((person) => person.displayName)
                          .join('、') || '无'}
                        。
                      </p>
                      <Space wrap>
                        <Button
                          disabled={
                            collaboration.pending || collaboration.uncertain
                          }
                          onClick={() => syncCollaboration(detail)}
                        >
                          载入服务器内容
                        </Button>
                        <Button
                          disabled={
                            collaboration.pending || collaboration.uncertain
                          }
                          onClick={() =>
                            setCollaborationBase({
                              id: detail.requirement.id,
                              rowVersion: detail.requirement.rowVersion,
                              userIds: detail.participants.map(
                                (person) => person.id,
                              ),
                              lifecycle: detail.requirement.lifecycle,
                            })
                          }
                        >
                          采用当前基准，保留我的修改
                        </Button>
                      </Space>
                    </>
                  }
                />
              )}
            <div className="row wrap mb">
              <span
                className={`badge ${detail.requirement.lifecycle === 'archived' ? '' : detail.requirement.inactive ? 'amber' : 'green'}`}
              >
                {statusLabel(detail.requirement)}
              </span>
              <span className="badge">
                {detail.requirement.businessNumber ??
                  `${businessNumber(detail.requirement.id)}`}
              </span>
              {collaborationDirty && (
                <span className="caption">有未保存修改</span>
              )}
              <span className="grow" />
              <Button
                className="btn small"
                size="small"
                icon={<ReloadOutlined />}
                disabled={collaboration.pending || mutating}
                loading={detailLoading}
                onClick={() => {
                  if (selectedId) void loadDetail(selectedId);
                }}
              >
                刷新详情
              </Button>
            </div>
            <h3>需求参与人 · {draftParticipants.length} 人</h3>
            {writeFeedback('participants')}
            <p className="caption">
              可选择当前项目的有效成员。参与名单不改变项目角色、审批权限或缺陷分配。
            </p>
            <div className="row wrap mt requirement-members">
              {members.map((person) => (
                <label className="chip" key={person.id} title={person.account}>
                  <input
                    type="checkbox"
                    checked={draftParticipants.includes(person.id)}
                    disabled={
                      mutating ||
                      collaboration.pending ||
                      collaboration.uncertain ||
                      deletionPendingForSelected
                    }
                    onChange={(e) => {
                      setRequirementFeedback(undefined);
                      setDraftParticipants((current) =>
                        e.target.checked
                          ? [...current, person.id]
                          : current.filter((id) => id !== person.id),
                      );
                    }}
                  />
                  {person.displayName}
                </label>
              ))}
            </div>
          </>
        )}
      </CommandDialog>
      <EditorDrawer
        title={
          panel === 'history'
            ? '版本历史'
            : (shownDetail?.requirement.title ?? '需求详情')
        }
        open={selectedId !== null && panel !== 'people'}
        onCancel={closeDetail}
        width={panel === 'history' ? 590 : 850}
        zIndex={uiLayers.detail}
        destroyOnHidden
        closable={!mutating}
        keyboard={!mutating}
        maskClosable={!mutating}
        footer={
          <Button disabled={mutating} onClick={closeDetail}>
            关闭
          </Button>
        }
      >
        {detailLoading && <Skeleton active />}
        {detailError && (
          <Alert
            type="error"
            showIcon
            title={detailError}
            className="section-alert"
          />
        )}
        {selectedId && archiveUncertain.includes(selectedId) && (
          <Alert
            type="warning"
            showIcon
            title="归档操作的结果待核对。"
            className="section-alert"
            action={
              <Button
                size="small"
                loading={detailLoading}
                onClick={() => {
                  void loadDetail(
                    selectedId,
                    historicalVersionId,
                    undefined,
                    true,
                  ).then((read) => {
                    if (read)
                      setArchiveUncertain((prior) =>
                        prior.filter((id) => id !== selectedId),
                      );
                  });
                }}
              >
                刷新需求状态
              </Button>
            }
          />
        )}
        {shownDetail && detail && panel === 'history' && (
          <div className="night-requirement-history">
            <h3>{detail.requirement.title}</h3>
            {detail.versions.map((version) => (
              <button
                type="button"
                key={version.id}
                onClick={() => {
                  setPanel('detail');
                  setHistoricalVersionId(
                    version.id === detail.currentVersion.id
                      ? undefined
                      : version.id,
                  );
                }}
              >
                <span className="between">
                  <strong>
                    资料 v{version.versionNo}
                    {version.id === detail.currentVersion.id ? ' · 当前' : ''}
                  </strong>
                  <time dateTime={version.createdAt}>
                    {formatBeijingTime(version.createdAt, true)}
                  </time>
                </span>
                <span>{version.summary || '未填写变更说明'}</span>
                <small>{version.materials.length} 份材料</small>
              </button>
            ))}
          </div>
        )}
        {panel === 'detail' && shownDetail && detail && (
          <>
            {!historicalVersionId && (
              <div className="row wrap mb">
                <span className="badge">{statusLabel(detail.requirement)}</span>
                <span className="caption grow">
                  {detail.participants
                    .map((person) => person.displayName)
                    .join('、') || '尚无参与人'}
                </span>
                <Button
                  onClick={() => openCurrent(detail.requirement.id, 'people')}
                >
                  管理参与人
                </Button>
                <Button
                  onClick={() => openCurrent(detail.requirement.id, 'history')}
                >
                  版本历史
                </Button>
              </div>
            )}
            <div className="requirement-version-toolbar">
              <Space wrap>
                <h3>{historicalVersionId ? '资料快照' : '需求资料'}</h3>
                {!historicalVersionId && writeFeedback('materials')}
                {historicalVersionId ? (
                  <Button onClick={() => openCurrent(detail.requirement.id)}>
                    查看当前资料
                  </Button>
                ) : (
                  <StatusTag tone="neutral">
                    当前 v{detail.currentVersion.versionNo}
                  </StatusTag>
                )}
                {selectedVersion && (
                  <Button
                    href={publicLink(
                      `#issues?projectId=${project.id}&requirementId=${detail.requirement.id}${historicalVersionId ? '&requirementVersion=' + selectedVersion.id : ''}`,
                    )}
                  >
                    查看缺陷
                  </Button>
                )}
              </Space>
              {canEdit && !historicalVersionId && (
                <Button
                  type="primary"
                  disabled={
                    collaborationDirty ||
                    collaboration.pending ||
                    collaboration.uncertain ||
                    mutating ||
                    deletionPendingForSelected ||
                    detail.requirement.lifecycle === 'archived'
                  }
                  onClick={() => {
                    setComposerRequirement({
                      requirement: detail.requirement,
                      currentVersion: detail.currentVersion,
                    });
                    setComposerOpen(true);
                  }}
                >
                  更新需求资料
                </Button>
              )}
            </div>
            {!historicalVersionId &&
              (detail.predecessor || detail.successors.length > 0) && (
                <div className="row wrap mt">
                  {detail.predecessor && (
                    <Button
                      size="small"
                      onClick={() =>
                        openCurrent(detail.predecessor!.requirementId)
                      }
                    >
                      前序需求 · {detail.predecessor.title}
                    </Button>
                  )}
                  {detail.successors.map((next) => (
                    <Button
                      key={next.requirementId}
                      size="small"
                      onClick={() => openCurrent(next.requirementId)}
                    >
                      后续需求 · {next.title}
                    </Button>
                  ))}
                </div>
              )}
            {tester && !historicalVersionId && (
              <div className="row mt">
                <Button
                  className="btn small"
                  size="small"
                  loading={mutating}
                  disabled={
                    collaborationDirty ||
                    collaboration.pending ||
                    collaboration.uncertain ||
                    deletionPendingForSelected ||
                    archiveUncertain.includes(detail.requirement.id)
                  }
                  onClick={() => void archiveRequirement()}
                >
                  {detail.requirement.archivedAt
                    ? '恢复至当前需求'
                    : '归档需求'}
                </Button>
                <Dropdown
                  classNames={{ root: 'compact-action-menu' }}
                  trigger={['click']}
                  disabled={
                    deletionBlocked ||
                    deletionPendingForSelected ||
                    detailLoading
                  }
                  menu={{
                    items: [{ key: 'delete', label: '永久删除', danger: true }],
                    onClick: () =>
                      setDeletionTarget({
                        requirementId: detail.requirement.id,
                        name: detail.requirement.title,
                        session: crypto.randomUUID(),
                      }),
                  }}
                >
                  <Button size="small" icon={<AppIcon name="more" />}>
                    更多
                  </Button>
                </Dropdown>
              </div>
            )}
            {selectedVersion && (
              <>
                {historicalVersionId && (
                  <p className="caption">
                    历史资料只读 · 资料快照 v{selectedVersion.versionNo} ·{' '}
                    {formatBeijingTime(selectedVersion.createdAt, true)}
                  </p>
                )}
                {selectedVersion.summary && (
                  <Typography.Paragraph className="section-alert">
                    {selectedVersion.summary}
                  </Typography.Paragraph>
                )}
                <details className="caption technical-details">
                  <summary>版本校验信息</summary>
                  <Typography.Paragraph type="secondary">
                    材料集合摘要：
                    <Typography.Text code>
                      {selectedVersion.materialSetDigest}
                    </Typography.Text>
                  </Typography.Paragraph>
                </details>
                <Table<Material>
                  rowKey="id"
                  dataSource={selectedVersion.materials}
                  pagination={false}
                  size="small"
                  scroll={{ x: 730 }}
                  columns={[
                    { title: '材料', dataIndex: 'originalName' },
                    {
                      title: '用途',
                      render: (_, material) => (
                        <Tag>{purposeLabels[material.purpose]}</Tag>
                      ),
                    },
                    {
                      title: '可读性',
                      render: (_, material) =>
                        readabilityLabels[material.readability],
                    },
                    {
                      title: '原件与预览',
                      render: (_, material) =>
                        material.sourceLink ? (
                          <Space direction="vertical" size={2}>
                            <a
                              href={material.sourceLink}
                              target="_blank"
                              rel="noreferrer"
                            >
                              查看来源链接
                            </a>
                            <Typography.Text type="secondary">
                              保存链接不代表平台已读取
                            </Typography.Text>
                          </Space>
                        ) : material.sourceLinkUnavailableReason ? (
                          <Typography.Text type="warning">
                            {material.sourceLinkUnavailableReason ===
                            'AUTHENTICATION_SOURCE_LINK'
                              ? '来源链接包含认证信息，已隐藏；原历史和其他材料保留。'
                              : material.sourceLinkUnavailableReason ===
                                  'UNSUPPORTED_SOURCE_LINK_PROTOCOL'
                                ? '来源链接协议不可用，已隐藏；原历史保留。'
                                : '原来源链接格式不可用，已隐藏；其他材料仍可查看。'}
                          </Typography.Text>
                        ) : material.fileResourceId ? (
                          <Space>
                            <Button
                              icon={<EyeOutlined />}
                              onClick={() => setPreview(material)}
                            >
                              预览
                            </Button>
                            <Button
                              icon={<DownloadOutlined />}
                              onClick={() => {
                                if (material.fileResourceId)
                                  void downloadPrivateFile(
                                    material.fileResourceId,
                                    material.originalName,
                                  ).catch((err: unknown) =>
                                    message.error(describeError(err)),
                                  );
                              }}
                            >
                              原件
                            </Button>
                          </Space>
                        ) : (
                          <Tag color="red">材料引用缺失</Tag>
                        ),
                    },
                  ]}
                />
                <Space className="section-alert" wrap>
                  <Button
                    disabled={
                      collaborationDirty ||
                      collaboration.pending ||
                      collaboration.uncertain ||
                      mutating
                    }
                    onClick={() =>
                      cases(
                        detail.requirement,
                        selectedVersion,
                        'UI',
                        Boolean(historicalVersionId),
                      )
                    }
                  >
                    查看 UI 用例
                  </Button>
                  <Button
                    disabled={
                      collaborationDirty ||
                      collaboration.pending ||
                      collaboration.uncertain ||
                      mutating
                    }
                    onClick={() =>
                      cases(
                        detail.requirement,
                        selectedVersion,
                        'API',
                        Boolean(historicalVersionId),
                      )
                    }
                  >
                    查看接口用例
                  </Button>
                </Space>
              </>
            )}
          </>
        )}
      </EditorDrawer>
      <RequirementComposer
        projectId={project.id}
        target={composerRequirement}
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onSaved={saved}
      />
      <MaterialPreview material={preview} onClose={() => setPreview(null)} />
      {tester && deletionTarget && (
        <RequirementDeleteDialog
          key={deletionTarget.session}
          userId={me.user.id}
          projectId={project.id}
          tester={tester}
          blocked={deletionBlocked}
          target={deletionTarget}
          onClose={() => setDeletionTarget(null)}
          onViewHistory={() => {
            setDeletionTarget(null);
            openCurrent(deletionTarget.requirementId, 'history');
          }}
          {...(archiveTarget &&
          !archiveTarget.archivedAt &&
          !archiveUncertain.includes(archiveTarget.id)
            ? {
                onArchive: () => {
                  setDeletionTarget(null);
                  void archiveRequirement(archiveTarget);
                },
              }
            : {})}
          onDeleted={(id) => {
            if (deletionContextRef.current !== deletionContext) return;
            setSelectedId((current) => (current === id ? null : current));
            setDetail((current) =>
              current?.requirement.id === id ? null : current,
            );
            setCollaborationBase((current) =>
              current?.id === id ? null : current,
            );
            const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
            if (
              routeLocation.hash.startsWith('#requirements') &&
              query.get('requirementId') === id
            )
              routeLocation.hash = `requirements?projectId=${project.id}`;
            void load();
          }}
        />
      )}
    </>
  );
}
