import { businessOptionLabel, businessNumber } from './business-numbers';
import { EditorDrawer } from './editor-drawer';
import { InlineNotice } from './inline-notice';
import { AuxiliaryAction } from './auxiliary-action';
import {
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import type { ReactNode, SetStateAction } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
} from 'antd';
import {
  DeleteOutlined,
  FileAddOutlined,
  LinkOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import { requirementSchema } from '../../../packages/contracts/src/domain';
import {
  addRequirementVersionResourceInputSchema,
  createRequirementResourceInputSchema as createRequirementInputSchema,
  requirementCandidatesSchema,
  requirementPageSchema,
  requirementVersionCreatedSchema,
} from '../../../packages/contracts/src/requirements';
import type {
  RequirementDetail,
  RequirementMaterialInput,
} from '../../../packages/contracts/src/requirements';
import { api, describeError, isUncertainMutationError } from './api';
import { uiLayers } from './ui-layers';
import { safeSourceLinkSchema } from '../../../packages/contracts/src/source-links';
import { uploadProjectFile } from './file-channel';
import {
  useProjectFileCapabilities,
  resourceByteLabel,
  webFileBinaryMaximumBytes,
  type FileCapabilities,
} from './file-capabilities';
import {
  currentIdentityOwner,
  identityContextEpoch,
  subscribeIdentityChanges,
} from './identity-context';
import { ApiError } from './api';

export type Requirement = z.infer<typeof requirementSchema>;
type DraftMaterial = {
  id: string;
  purpose: RequirementMaterialInput['purpose'];
  originalName: string;
  sourceLink?: string;
  file?: File;
  fileResourceId?: string;
  registeredFileId?: string;
  acceptedCapabilities?: FileCapabilities;
  localFileId: string;
  readability: RequirementMaterialInput['readability'];
  state: 'local' | 'uploading' | 'verified' | 'failed';
  error?: string;
  sourceUnavailable?: boolean;
};
export const purposeLabels = {
  requirement: '主需求',
  prototype: 'HTML 原型',
  supplement: '补充说明',
};
export const readabilityLabels = {
  readable: '可读',
  unreadable: '不可读',
  notChecked: '未检查',
  partial: '部分可读',
};

export function RequirementComposer({
  projectId,
  target,
  open,
  onClose,
  onSaved,
}: {
  projectId: string;
  target:
    | {
        requirement: Requirement;
        currentVersion: RequirementDetail['currentVersion'];
      }
    | undefined;
  open: boolean;
  onClose: () => void;
  onSaved: (id: string, versionNo?: number) => Promise<void>;
}) {
  const [form] = Form.useForm<{
    title: string;
    businessNumber: string;
    summary: string;
    predecessorRequirementId?: string;
  }>();
  const [materialRecord, setMaterialRecord] = useState<{
    key: object | null;
    items: DraftMaterial[];
  }>({ key: null, items: [] });
  const [readyScope, setReadyScope] = useState<object | null>(null);
  const requirement = target?.requirement;
  const currentVersion = target?.currentVersion;
  const replacing = target !== undefined;
  const [predecessorSearch, setPredecessorSearch] = useState('');
  const [predecessorChoices, setPredecessorChoices] = useState<
    { value: string; label: string }[]
  >([]);
  const [predecessorLoading, setPredecessorLoading] = useState(false);
  const [predecessorError, setPredecessorError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [lookupPending, setLookupPending] = useState(false);
  const [adoptingVersion, setAdoptingVersion] = useState<string>();
  const [error, setError] = useState<string>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [candidates, setCandidates] =
    useState<z.infer<typeof requirementCandidatesSchema>>();
  const [link, setLink] = useState('');
  const [linkName, setLinkName] = useState('');
  const [discardOpen, setDiscardOpen] = useState(false);
  const submissionId = useRef(crypto.randomUUID());
  const lookupGeneration = useRef(0);
  const identity = useSyncExternalStore(
      subscribeIdentityChanges,
      identityContextEpoch,
      identityContextEpoch,
    ),
    actor = currentIdentityOwner();
  const scope = useMemo(
    () => ({
      projectId,
      identity,
      actor,
      open,
      alive: false,
      ready: false,
      busy: false,
      abort: new AbortController(),
    }),
    [projectId, identity, actor, open, requirement?.id, currentVersion?.id],
  );
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const current = () =>
    activeScope.current === scope &&
    scope.alive &&
    scope.ready &&
    scope.open &&
    scope.actor !== null &&
    !scope.abort.signal.aborted &&
    scope.identity === identityContextEpoch() &&
    scope.actor === currentIdentityOwner();
  const assertCurrent = () => {
    if (!current())
      throw new ApiError(
        '当前身份或项目已变化，旧材料操作未继续；已发送的原提交请核对原回执。',
        409,
        'UPLOAD_CONTEXT_CHANGED',
      );
  };
  useLayoutEffect(() => {
    if (scope.abort.signal.aborted) scope.abort = new AbortController();
    scope.alive = true;
    return () => {
      scope.alive = false;
      scope.ready = false;
      scope.abort.abort();
    };
  }, [scope]);
  useEffect(() => {
    setPredecessorSearch('');
    setPredecessorChoices([]);
    setPredecessorError(undefined);
  }, [scope]);
  useEffect(() => {
    if (!scope.open || replacing) return;
    const controller = new AbortController();
    const query = new URLSearchParams({
      pageSize: '50',
      search: predecessorSearch.trim(),
    });
    setPredecessorLoading(true);
    setPredecessorError(undefined);
    const timer = window.setTimeout(() => {
      void Promise.all(
        [false, true].map((archived) => {
          query.set('archived', String(archived));
          return api(
            '/projects/' + scope.projectId + '/requirements/page?' + query,
            { signal: controller.signal },
            requirementPageSchema,
          );
        }),
      )
        .then((pages) => {
          if (controller.signal.aborted) return;
          const options = pages.flatMap((page) =>
            page.requirements.map((item) => ({
              value: item.id,
              label: [
                item.businessNumber,
                item.title,
                item.lifecycle === 'archived' ? '已归档' : undefined,
              ]
                .filter(Boolean)
                .join(' · '),
            })),
          );
          const selected = form.getFieldValue('predecessorRequirementId');
          setPredecessorChoices((previous) => [
            ...options,
            ...previous.filter(
              (choice) =>
                choice.value === selected &&
                !options.some((option) => option.value === selected),
            ),
          ]);
        })
        .catch((failure: unknown) => {
          if (!controller.signal.aborted)
            setPredecessorError(describeError(failure));
        })
        .finally(() => {
          if (!controller.signal.aborted) setPredecessorLoading(false);
        });
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [scope, replacing, predecessorSearch, form]);

  const capabilities = useProjectFileCapabilities(projectId, open),
    limits = capabilities.data?.limits;
  const countLimit = limits?.maxFilesPerBatch;
  const draftReady = readyScope === scope && scope.ready;
  const draftPending = draftReady && pending;
  const materials = materialRecord.key === scope ? materialRecord.items : [];
  const materialSnapshot = (items: DraftMaterial[]) =>
    JSON.stringify(
      items.map((item) => [
        item.id,
        item.purpose,
        item.originalName,
        item.sourceLink,
        item.readability,
      ]),
    );
  const materialSignature = materialSnapshot(materials);
  const currentMaterialSignature = useRef(materialSignature);
  const initialMaterials = useRef<DraftMaterial[]>([]);
  const originalFields = useRef('');
  currentMaterialSignature.current = materialSignature;
  useEffect(() => setCandidates(undefined), [materialSignature]);
  function setMaterials(change: SetStateAction<DraftMaterial[]>) {
    setMaterialRecord((previous) => {
      if (!current()) return previous;
      const owned = previous.key === scope ? previous.items : [];
      return {
        key: scope,
        items: typeof change === 'function' ? change(owned) : change,
      };
    });
  }
  const uniqueBytes = new Map<string, bigint>();
  for (const material of materials)
    if (material.file)
      uniqueBytes.set(
        material.fileResourceId ??
          material.registeredFileId ??
          material.localFileId,
        BigInt(material.file.size),
      );
  const materialBytes = [...uniqueBytes.values()].reduce(
    (sum, value) => sum + value,
    0n,
  );
  const uploadContext = (id: string) => ({
    signal: scope.abort.signal,
    isCurrent: current,
    onRegistered: (file: { id: string }) =>
      update(id, { registeredFileId: file.id }),
    onAccepted: (_file: unknown, caps: FileCapabilities) =>
      update(id, { acceptedCapabilities: caps }),
  });
  useEffect(() => {
    if (open && !scope.ready && capabilities.status === 'ready') {
      if (
        activeScope.current !== scope ||
        !scope.alive ||
        scope.actor === null ||
        scope.identity !== identityContextEpoch() ||
        scope.actor !== currentIdentityOwner() ||
        (requirement && requirement.projectId !== projectId)
      )
        return;
      form.resetFields();
      form.setFieldsValue({
        title: replacing ? (requirement?.title ?? '') : '',
        businessNumber: replacing ? (requirement?.businessNumber ?? '') : '',
        summary: replacing ? (currentVersion?.summary ?? '') : '',
      });
      originalFields.current = JSON.stringify(form.getFieldsValue(true));
      setUnconfirmed(false);
      scope.ready = true;
      const savedMaterials: DraftMaterial[] =
        replacing && currentVersion
          ? currentVersion.materials.map((material) => ({
              id: material.id,
              localFileId: material.id,
              originalName: material.originalName,
              purpose: material.purpose,
              readability: material.readability,
              state: material.sourceLinkUnavailableReason
                ? 'failed'
                : 'verified',
              ...(material.fileResourceId && {
                fileResourceId: material.fileResourceId,
              }),
              ...(material.sourceLink && { sourceLink: material.sourceLink }),
              ...(material.sourceLinkUnavailableReason && {
                sourceUnavailable: true,
                error: '原来源地址不可用，请移除该行并添加可用链接。',
              }),
            }))
          : [];
      initialMaterials.current = savedMaterials;
      setMaterials(savedMaterials);
      setError(undefined);
      setCandidates(undefined);
      setLink('');
      setLinkName('');
      setDiscardOpen(false);
      setPending(false);
      setLookupPending(false);
      submissionId.current = crypto.randomUUID();
      setReadyScope(scope);
    }
  }, [scope, form, capabilities.status]);

  function update(id: string, change: Partial<DraftMaterial>) {
    if (!current()) return;
    setMaterials((previous) =>
      current()
        ? previous.map((item) =>
            item.id === id ? { ...item, ...change } : item,
          )
        : previous,
    );
  }
  function requestClose() {
    if (
      activeScope.current !== scope ||
      !scope.alive ||
      !scope.open ||
      scope.busy
    )
      return;
    if (!draftReady) {
      onClose();
      return;
    }
    if (!current() || pending) return;
    if (
      (materialRecord.key === scope &&
        materialSignature !== materialSnapshot(initialMaterials.current)) ||
      JSON.stringify(form.getFieldsValue(true)) !== originalFields.current ||
      link.trim() ||
      linkName.trim()
    )
      setDiscardOpen(true);
    else onClose();
  }
  function addFile(file: File, selectedFiles: File[]) {
    if (!current() || !limits) {
      setError('请先读取项目文件限额。');
      return false;
    }
    if (materials.length + selectedFiles.length > limits.maxFilesPerBatch) {
      setError(
        `材料最多可添加 ${limits.maxFilesPerBatch} 份，请减少选择后重新添加。`,
      );
      return false;
    }
    if (
      file.size > webFileBinaryMaximumBytes ||
      BigInt(file.size) > BigInt(limits.maxFileBytes)
    ) {
      setError(
        `「${file.name}」超过本次读取的单文件 ${resourceByteLabel(limits.maxFileBytes)} 限额。`,
      );
      return false;
    }
    const id = crypto.randomUUID();
    setMaterials((previous) =>
      current() && previous.length < limits.maxFilesPerBatch
        ? [
            ...previous,
            {
              id,
              localFileId: id,
              file,
              originalName: file.name,
              purpose: 'requirement',
              readability: 'notChecked',
              state: 'local',
            },
          ]
        : previous,
    );
    return false;
  }
  function addLink() {
    try {
      assertCurrent();
      if (!limits) throw new Error('材料限额尚未核对，请先读取真实限额。');
      if (!safeSourceLinkSchema.safeParse(link.trim()).success)
        throw new Error(
          '来源链接须为无账号、密码或Token认证参数的HTTP(S)地址。',
        );
      const url = new URL(link);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error('来源链接须为无内嵌账号密码的 HTTP(S) 地址。');
      if (!linkName.trim()) throw new Error('请填写来源名称。');
      if (materials.length >= limits.maxFilesPerBatch)
        throw new Error(`最多可添加 ${limits.maxFilesPerBatch} 份材料。`);
      const id = crypto.randomUUID();
      setMaterials((previous) =>
        current()
          ? [
              ...previous,
              {
                id,
                localFileId: id,
                originalName: linkName.trim(),
                sourceLink: url.href,
                purpose: 'supplement',
                readability: 'notChecked',
                state: 'local',
              },
            ]
          : previous,
      );
      setLink('');
      setLinkName('');
      setError(undefined);
    } catch (err) {
      setError(describeError(err));
    }
  }
  async function lookup() {
    if (!current() || scope.busy) return;
    const lookupId = ++lookupGeneration.current;
    const title: unknown = form.getFieldValue('title');
    const number: unknown = form.getFieldValue('businessNumber');
    if (typeof title !== 'string' || !title.trim()) {
      setError('先填写需求名称，再查找候选。');
      return;
    }
    setLookupPending(true);
    scope.busy = true;
    setError(undefined);
    try {
      const finished: DraftMaterial[] = [];
      for (const material of materials) {
        if (material.file && !material.fileResourceId)
          finished.push(await uploadMaterial(material));
        else finished.push(material);
      }
      assertCurrent();
      const response = await api(
        `/projects/${projectId}/requirements/candidates`,
        {
          method: 'POST',
          signal: scope.abort.signal,
          body: {
            title,
            businessNumber:
              typeof number === 'string' && number.trim()
                ? number.trim()
                : null,
            ...(finished.length
              ? {
                  materials: finished.map((item, order) => ({
                    purpose: item.purpose,
                    originalName: item.originalName,
                    readability: item.readability,
                    order,
                    ...(item.fileResourceId
                      ? { fileResourceId: item.fileResourceId }
                      : {}),
                    ...(item.sourceLink ? { sourceLink: item.sourceLink } : {}),
                  })),
                }
              : {}),
          },
        },
        requirementCandidatesSchema,
      );
      if (
        current() &&
        lookupId === lookupGeneration.current &&
        materialSignature === currentMaterialSignature.current &&
        form.getFieldValue('title') === title &&
        form.getFieldValue('businessNumber') === number
      )
        setCandidates((previous) => (current() ? response : previous));
    } catch (err) {
      if (current() && lookupId === lookupGeneration.current)
        setError(describeError(err));
    } finally {
      scope.busy = false;
      if (current() && lookupId === lookupGeneration.current)
        setLookupPending(false);
    }
  }
  async function openExisting(candidate: Requirement) {
    if (!current() || scope.busy) return;
    scope.busy = true;
    setAdoptingVersion(candidate.id);
    try {
      await onSaved(candidate.id);
      if (current()) onClose();
    } catch (failure) {
      if (current()) setError(describeError(failure));
    } finally {
      scope.busy = false;
      if (current()) setAdoptingVersion(undefined);
    }
  }
  async function uploadMaterial(material: DraftMaterial) {
    assertCurrent();
    if (!material.file)
      throw new Error('原文件不在当前草稿，请核对原登记，不自动换文件。');
    update(material.id, { state: 'uploading', error: '' });
    try {
      const uploaded = await uploadProjectFile(
        projectId,
        material.file,
        material.localFileId,
        undefined,
        uploadContext(material.id),
      );
      assertCurrent();
      const ready = {
        ...material,
        fileResourceId: uploaded.id,
        state: 'verified' as const,
      };
      update(material.id, ready);
      return ready;
    } catch (error) {
      update(material.id, { state: 'failed', error: describeError(error) });
      throw error;
    }
  }
  async function retransmit(material: DraftMaterial) {
    if (!current() || scope.busy || !material.registeredFileId) return;
    scope.busy = true;
    setPending(true);
    setError(undefined);
    try {
      await uploadMaterial(material);
    } catch (error) {
      if (current()) setError(describeError(error));
    } finally {
      scope.busy = false;
      if (current()) setPending(false);
    }
  }
  async function save(values: {
    title: string;
    businessNumber: string;
    summary: string;
    predecessorRequirementId?: string;
  }) {
    if (!current() || scope.busy) return;
    if (!limits) {
      setError('请先读取项目文件限额。');
      return;
    }
    if (!materials.length) {
      setError('请至少选择一份文件或来源链接，并说明用途。');
      return;
    }
    if (materials.some((material) => material.sourceUnavailable)) {
      setError('请先替换或移除无法读取的来源链接。');
      return;
    }
    setPending(true);
    scope.busy = true;
    const originalSubmissionId = submissionId.current;
    setError(undefined);
    try {
      const finished: DraftMaterial[] = [];
      for (const material of materials) {
        if (material.file && !material.fileResourceId) {
          finished.push(await uploadMaterial(material));
        } else finished.push(material);
      }
      const materialInputs: RequirementMaterialInput[] = finished.map(
        (item, order) => ({
          purpose: item.purpose,
          originalName: item.originalName,
          readability: item.readability,
          order,
          ...(item.fileResourceId
            ? { fileResourceId: item.fileResourceId }
            : {}),
          ...(item.sourceLink ? { sourceLink: item.sourceLink } : {}),
        }),
      );
      const input =
        replacing && target
          ? addRequirementVersionResourceInputSchema.parse({
              submissionId: originalSubmissionId,
              baseVersionId: target.currentVersion.id,
              ...(values.title.trim() !== target.requirement.title && {
                title: values.title.trim(),
              }),
              summary: values.summary ?? '',
              materials: materialInputs,
            })
          : createRequirementInputSchema.parse({
              projectId,
              submissionId: originalSubmissionId,
              title: values.title,
              businessNumber: values.businessNumber?.trim() || null,
              summary: values.summary ?? '',
              materials: materialInputs,
              ...(values.predecessorRequirementId && {
                predecessorRequirementId: values.predecessorRequirementId,
              }),
            });
      const path = `/projects/${projectId}/requirements${replacing && target ? `/${target.requirement.id}/current-materials` : ''}`;
      assertCurrent();
      const result = await api(
        path,
        {
          method: replacing ? 'PUT' : 'POST',
          body: input,
          signal: scope.abort.signal,
        },
        requirementVersionCreatedSchema,
      );
      assertCurrent();
      await onSaved(
        result.requirement.id,
        replacing ? result.version.versionNo : undefined,
      );
      assertCurrent();
      onClose();
    } catch (err) {
      if (current()) {
        if (isUncertainMutationError(err)) setUnconfirmed(true);
        setError(
          err instanceof z.ZodError
            ? err.issues.map((issue) => issue.message).join('；')
            : describeError(err),
        );
      }
    } finally {
      scope.busy = false;
      if (current()) setPending(false);
    }
  }

  return (
    <>
      <EditorDrawer
        title={replacing ? '更新需求资料' : '新增需求'}
        open={open}
        zIndex={uiLayers.dialog}
        width={850}
        rootClassName="night-requirement-editor"
        onCancel={requestClose}
        closable={!draftPending}
        maskClosable={!draftPending}
        keyboard={!draftPending}
        footer={
          <Space>
            <Button disabled={draftPending} onClick={requestClose}>
              取消
            </Button>
            <Button
              type="primary"
              loading={draftPending}
              disabled={
                !draftReady ||
                capabilities.status !== 'ready' ||
                lookupPending ||
                Boolean(adoptingVersion)
              }
              onClick={() => form.submit()}
            >
              {draftPending
                ? '完整上传与保存中'
                : replacing
                  ? '保存当前资料'
                  : '创建需求'}
            </Button>
          </Space>
        }
        destroyOnHidden
      >
        {capabilities.status === 'error' && (
          <Alert
            className="section-alert"
            type="error"
            showIcon
            title={`文件限额读取失败：${capabilities.error ?? '请重试'}`}
            action={
              <Button size="small" onClick={capabilities.refresh}>
                重新读取
              </Button>
            }
          />
        )}
        {!draftReady ? (
          <Typography.Paragraph type="secondary">
            {capabilities.status === 'error' ? '' : '正在准备材料表单…'}
          </Typography.Paragraph>
        ) : (
          <>
            {error && (
              <Alert
                className="section-alert"
                type="error"
                title={error}
                showIcon
              />
            )}
            <Form
              form={form}
              layout="vertical"
              onValuesChange={() => setCandidates(undefined)}
              onFinish={(values: {
                title: string;
                businessNumber: string;
                summary: string;
              }) => void save(values)}
            >
              <div className="requirement-form-grid">
                <Form.Item
                  name="title"
                  label="需求名称"
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      max: 200,
                      message: '请输入需求名称（不超过 200 字符）',
                    },
                  ]}
                >
                  <Input maxLength={200} disabled={pending} />
                </Form.Item>
                <Form.Item
                  name="businessNumber"
                  label="需求编号（可留空）"
                  rules={[{ max: 100, message: '编号不超过 100 字符' }]}
                >
                  <Input maxLength={100} disabled={pending || replacing} />
                </Form.Item>
              </div>
              <div className="night-requirement-lookup">
                {' '}
                {!replacing && (
                  <Form.Item
                    name="predecessorRequirementId"
                    label="前序需求（可选）"
                    {...(predecessorError
                      ? { validateStatus: 'error', help: predecessorError }
                      : {})}
                  >
                    <Select
                      labelRender={businessOptionLabel}
                      allowClear
                      showSearch
                      filterOption={false}
                      onSearch={(value) =>
                        setPredecessorSearch(value.slice(0, 200))
                      }
                      loading={predecessorLoading}
                      disabled={draftPending}
                      options={predecessorChoices}
                      placeholder="按编号或名称查找前序需求"
                    />
                  </Form.Item>
                )}
                {!requirement && (
                  <Space className="section-alert" wrap>
                    <Button
                      icon={<SearchOutlined />}
                      onClick={() => void lookup()}
                      loading={lookupPending}
                      disabled={pending}
                    >
                      查找已有需求
                    </Button>
                    <AuxiliaryAction
                      label="AI语义查找"
                      disabled={pending || capabilities.status !== 'ready'}
                      source={async () => {
                        assertCurrent();
                        const values = await form.validateFields([
                          'title',
                          'businessNumber',
                          'summary',
                        ]);
                        const ready: RequirementMaterialInput[] = [];
                        for (const item of materials) {
                          let fileResourceId = item.fileResourceId;
                          if (item.file && !fileResourceId) {
                            fileResourceId = (await uploadMaterial(item))
                              .fileResourceId;
                          }
                          ready.push({
                            purpose: item.purpose,
                            originalName: item.originalName,
                            readability: item.readability,
                            order: ready.length,
                            ...(fileResourceId ? { fileResourceId } : {}),
                            ...(item.sourceLink
                              ? { sourceLink: item.sourceLink }
                              : {}),
                          });
                        }
                        assertCurrent();
                        return {
                          purpose: 'requirementLookup',
                          projectId,
                          title: values.title,
                          businessNumber: values.businessNumber?.trim() || null,
                          summary: values.summary ?? '',
                          materials: ready,
                        };
                      }}
                    />
                  </Space>
                )}
              </div>{' '}
              {candidates && !target && (
                <CardLike>
                  {!candidates.materialMatchComplete && materials.length > 0 ? (
                    <Alert
                      showIcon
                      type="warning"
                      title={candidates.lookupMessage}
                    />
                  ) : (
                    candidates.candidates.length > 0 && (
                      <p>{candidates.lookupMessage}</p>
                    )
                  )}
                  <Table
                    size="small"
                    rowKey="id"
                    pagination={false}
                    dataSource={candidates.candidates}
                    locale={{
                      emptyText: '按本次匹配条件未找到候选需求。',
                    }}
                    columns={[
                      { title: '候选名称', dataIndex: 'title' },
                      {
                        title: '编号',
                        dataIndex: 'businessNumber',
                        render: (value: string | null) => value ?? '—',
                      },
                      {
                        title: '材料匹配',
                        render: (_, candidate) =>
                          candidates.exactMaterialMatches.some(
                            (match) =>
                              match.requirementId === candidate.id &&
                              match.versionNo === match.latestVersionNo,
                          ) ? (
                            <Tag>当前资料相同</Tag>
                          ) : candidates.exactMaterialMatches.some(
                              (match) => match.requirementId === candidate.id,
                            ) ? (
                            <Tag>已有相同的资料快照</Tag>
                          ) : (
                            '—'
                          ),
                      },
                      {
                        title: '操作',
                        render: (_, candidate) => (
                          <Button
                            disabled={Boolean(adoptingVersion)}
                            loading={adoptingVersion === candidate.id}
                            onClick={() => void openExisting(candidate)}
                          >
                            查看已有需求
                          </Button>
                        ),
                      },
                    ]}
                  />
                  {candidates.candidates.length > 0 && (
                    <p className="caption">查看已有需求会关闭本次新建表单。</p>
                  )}
                </CardLike>
              )}
              {requirement && (
                <InlineNotice
                  className="section-alert"

                  title={
                    replacing
                      ? requirement.title
                      : `前序需求 · ${requirement.title}`
                  }
                />
              )}
              <Form.Item
                name="summary"
                label={replacing ? '资料变更说明' : '材料说明'}
                rules={[{ max: 10000, message: '说明不超过 10000 字符' }]}
              >
                <Input.TextArea
                  rows={2}
                  maxLength={10000}
                  showCount
                  disabled={pending}
                  placeholder="说明主需求、原型或补充材料的变化；此处不编辑需求原文"
                />
              </Form.Item>
            </Form>
            <div className="night-material-uploader">
              <Typography.Title level={5}>
                本版材料（{materials.length}/{countLimit ?? '—'}）
              </Typography.Title>
              <Upload
                multiple
                showUploadList={false}
                beforeUpload={addFile}
                disabled={
                  pending || !countLimit || materials.length >= countLimit
                }
              >
                <Button
                  icon={<FileAddOutlined />}
                  disabled={
                    pending || !countLimit || materials.length >= countLimit
                  }
                >
                  选择文件
                </Button>
              </Upload>
            </div>
            <Typography.Paragraph type="secondary">
              每文件 {limits ? resourceByteLabel(limits.maxFileBytes) : '—'}
              ，每版文件总量{' '}
              {limits ? resourceByteLabel(limits.maxSubmissionBytes) : '—'}
              ，最多 {countLimit ?? '—'} 份材料。
            </Typography.Paragraph>
            <Typography.Paragraph
              type={
                limits && materialBytes > BigInt(limits.maxSubmissionBytes)
                  ? 'warning'
                  : 'secondary'
              }
            >
              本版唯一文件预计总量 {resourceByteLabel(materialBytes.toString())}
            </Typography.Paragraph>
            <Space.Compact block className="section-alert">
              <Input
                aria-label="来源名称"
                placeholder="来源名称"
                value={linkName}
                onChange={(event) => {
                  if (current()) setLinkName(event.target.value);
                }}
                disabled={pending}
                maxLength={512}
              />
              <Input
                aria-label="来源链接"
                placeholder="https://…（保存不代表已读取登录态内容）"
                value={link}
                onChange={(event) => {
                  if (current()) setLink(event.target.value);
                }}
                disabled={pending}
                maxLength={4000}
              />
              <Button
                icon={<LinkOutlined />}
                onClick={addLink}
                disabled={
                  pending || !countLimit || materials.length >= countLimit
                }
              >
                添加来源
              </Button>
            </Space.Compact>
            {materials.length > 0 && (
              <Table<DraftMaterial>
                rowKey="id"
                size="small"
                dataSource={materials}
                pagination={false}
                scroll={{ x: 780 }}
                columns={[
                  {
                    title: '材料名称',
                    render: (_, material) => (
                      <Space direction="vertical" size={0}>
                        <Typography.Text>
                          {material.originalName}
                        </Typography.Text>
                        {material.sourceLink ? (
                          <Typography.Text type="secondary">
                            来源链接 · 未自动读取
                          </Typography.Text>
                        ) : (
                          <Typography.Text type="secondary">
                            {material.file
                              ? `${(material.file.size / 1024).toFixed(1)} KiB`
                              : ''}
                          </Typography.Text>
                        )}
                        {material.error && (
                          <Typography.Text type="danger">
                            {material.error}
                          </Typography.Text>
                        )}
                        {material.acceptedCapabilities && (
                          <Typography.Text type="secondary">
                            原登记单文件限额{' '}
                            {resourceByteLabel(
                              material.acceptedCapabilities.limits.maxFileBytes,
                            )}{' '}
                            · 原受理策略
                          </Typography.Text>
                        )}
                      </Space>
                    ),
                  },
                  {
                    title: '用途',
                    render: (_, material) => (
                      <Select
                        aria-label={`材料用途：${material.originalName}`}
                        value={material.purpose}
                        disabled={pending}
                        style={{ width: 130 }}
                        options={Object.entries(purposeLabels).map(
                          ([value, label]) => ({ value, label }),
                        )}
                        onChange={(purpose: DraftMaterial['purpose']) =>
                          update(material.id, { purpose })
                        }
                      />
                    ),
                  },
                  {
                    title: '可读性（人工标记）',
                    render: (_, material) => (
                      <Select
                        aria-label={`材料可读性：${material.originalName}`}
                        value={material.readability}
                        disabled={pending}
                        style={{ width: 130 }}
                        options={Object.entries(readabilityLabels).map(
                          ([value, label]) => ({ value, label }),
                        )}
                        onChange={(readability: DraftMaterial['readability']) =>
                          update(material.id, { readability })
                        }
                      />
                    ),
                  },
                  {
                    title: '文件状态',
                    render: (_, material) =>
                      material.sourceLink ? (
                        <Tag>来源引用</Tag>
                      ) : (
                        <Tag
                          color={
                            material.state === 'verified'
                              ? 'green'
                              : material.state === 'failed'
                                ? 'red'
                                : 'default'
                          }
                        >
                          {
                            {
                              local: '待完整上传',
                              uploading: '上传/校验中',
                              verified: '字节已验证',
                              failed: '上传未完成',
                            }[material.state]
                          }
                        </Tag>
                      ),
                  },
                  {
                    title: '操作',
                    render: (_, material) => (
                      <Space size={0}>
                        {material.file &&
                          material.registeredFileId &&
                          material.state !== 'verified' && (
                            <Button
                              type="link"
                              size="small"
                              disabled={pending}
                              onClick={() => void retransmit(material)}
                            >
                              完整重传
                            </Button>
                          )}
                        <Button
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          disabled={pending}
                          onClick={() =>
                            setMaterials((previous) =>
                              current()
                                ? previous.filter(
                                    (item) => item.id !== material.id,
                                  )
                                : previous,
                            )
                          }
                          aria-label={`移除材料 ${material.originalName}`}
                        >
                          移除
                        </Button>
                      </Space>
                    ),
                  },
                ]}
              />
            )}
            {unconfirmed && (
              <p>
                请核对原提交结果。提交标识{' '}
                <code>{businessNumber(submissionId.current)}</code>
              </p>
            )}
          </>
        )}
      </EditorDrawer>
      <Modal
        title="放弃未保存的修改？"
        open={discardOpen && draftReady}
        zIndex={uiLayers.confirmation}
        onCancel={() => setDiscardOpen(false)}
        footer={
          <Space>
            <Button autoFocus onClick={() => setDiscardOpen(false)}>
              继续编辑
            </Button>
            <Button
              onClick={() => {
                if (!current()) return;
                setDiscardOpen(false);
                onClose();
              }}
            >
              放弃修改
            </Button>
            <Button
              type="primary"
              onClick={() => {
                if (!current()) return;
                setDiscardOpen(false);
                form.submit();
              }}
            >
              {replacing ? '保存新版本' : '保存并创建'}
            </Button>
          </Space>
        }
      ></Modal>
    </>
  );
}

function CardLike({ children }: { children: ReactNode }) {
  return <div className="requirement-candidates">{children}</div>;
}
