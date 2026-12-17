import { nightTablePagination } from './table-pagination';
import { useCopyFeedback } from './use-copy-feedback';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Dropdown,
  Descriptions,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { Key } from 'react';
import { PlusOutlined } from '@ant-design/icons';
import { z } from 'zod';
import { idSchema } from '../../../packages/contracts/src/base';
import { apiRegressionQualificationListSchema } from '../../../packages/contracts/src/api-execution';
import { requirementEligibleParticipantsSchema } from '../../../packages/contracts/src/requirements';
import {
  apiQueueReceiptSchema,
  apiStartPreviewSchema,
  createPlanInputSchema,
  planDetailSchema,
  planImpactPreviewSchema,
  planListPageSchema,
  planPageEntrySchema,
  planReceiptSchema,
  revisePlanInputSchema,
  renamePlanInputSchema,
  uiPlanApprovalBasisSchema,
  uiPlanEligibilitySchema,
  uiPlanScopeSchema,
} from '../../../packages/contracts/src/plans';
import {
  assetListSchema,
  assetNavigationSchema,
} from '../../../packages/contracts/src/assets';
import type { Asset } from '../../../packages/contracts/src/assets';
import {
  apiAutomationListSchema,
  type ApiProjectAsset,
} from '../../../packages/contracts/src/api-automation';
import { testConfigurationListSchema } from '../../../packages/contracts/src/test-configuration';
import type { TestConfigurationView } from '../../../packages/contracts/src/test-configuration';
import { api, describeError } from './api';
import { uiLayers } from './ui-layers';
import type { Project } from './types';
import { reviewLabels, StatusTag } from './semantic-status';
import { BeijingTime } from './beijing-time';
import { DetailDrawer } from './detail-drawer';
import {
  ResultFilters,
  ResultListState,
  noMatchingResultsHint,
  QueryPagination,
} from './result-list';
import { PageHeading } from './page-heading';
import { AppIcon } from './app-icon';
import {
  businessOptionLabel,
  businessNumber,
  businessReference,
  humanText,
  routeLocation,
} from './business-numbers';
import { PlanScheduleSection, type Schedule } from './plan-schedules';
import { scheduleListSchema } from '../../../packages/contracts/src/schedules';
import {
  PlanningPendingBanner,
  PlanningRecovery,
  usePlanningCommand,
  usePlanningPending,
  PlanningActorContext,
} from './planning-command';
import './night-delivery.css';

type Plan = z.infer<typeof planReceiptSchema>['plan'];
type PlanDetail = z.infer<typeof planDetailSchema>;
type UiScope = z.infer<typeof uiPlanScopeSchema>;
type StartPreview = z.infer<typeof apiStartPreviewSchema>;
type QueueReceipt = z.infer<typeof apiQueueReceiptSchema>;
type Navigation = z.infer<typeof assetNavigationSchema>;
type PlanHandoff = {
  copy?: { name: string; environmentId: string; productBuild: string | null };
  kind: 'UI' | 'API';
  caseIds: string[];
  versionId: string | undefined;
  approvalBasis: z.infer<typeof uiPlanApprovalBasisSchema>[];
};

function readPlanHandoff(projectId?: string): PlanHandoff | null {
  if (!projectId) return null;
  const [path, search] = routeLocation.hash.replace(/^#\/?/, '').split('?');
  if (path !== 'plans') return null;
  const query = new URLSearchParams(search);
  const linkedProject = query.get('projectId');
  if (
    linkedProject === projectId &&
    query.get('create') === 'API' &&
    !query.has('caseId')
  )
    return {
      kind: 'API',
      caseIds: [],
      versionId: undefined,
      approvalBasis: [],
    };
  const kind = query.get('kind');
  if (
    (linkedProject && linkedProject !== projectId) ||
    (kind !== 'UI' && kind !== 'API')
  )
    return null;
  const caseIds = query.getAll('caseId');
  if (
    !caseIds.length ||
    caseIds.length > 10000 ||
    new Set(caseIds).size !== caseIds.length ||
    caseIds.some((id) => !idSchema.safeParse(id).success)
  )
    return null;
  const version = idSchema.safeParse(query.get('versionId'));
  const approvalIds = query.getAll('approvalSnapshotId');
  if (
    kind === 'UI' &&
    (!version.success || approvalIds.length !== caseIds.length)
  )
    return null;
  if (kind === 'API' && approvalIds.length) return null;
  const basis = z.array(uiPlanApprovalBasisSchema).safeParse(
    approvalIds.map((approvalSnapshotId, index) => ({
      caseId: caseIds[index],
      approvalSnapshotId,
    })),
  );
  if (!basis.success) return null;
  return {
    kind,
    caseIds,
    versionId: version.success ? version.data : undefined,
    approvalBasis: basis.data,
  };
}
interface PlanFields {
  name: string;
  environmentId: string;
  productBuild: string;
  requirementVersionId: string;
}

function PlanNameEditor({
  projectId,
  plan,
  onClose,
  onSaved,
}: {
  projectId: string;
  plan: Plan | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form] = Form.useForm<{ name: string }>();
  const command = usePlanningCommand(
    projectId,
    plan ? `${projectId}:${plan.id}:name` : null,
  );
  useEffect(() => {
    form.setFieldsValue({ name: plan?.name ?? '' });
  }, [plan, form]);
  const close = () => {
    if (command.pending) return;
    onClose();
  };
  return (
    <Modal
      title="修改计划名称"
      open={plan !== null}
      onCancel={close}
      okText="保存名称"
      confirmLoading={command.pending}
      okButtonProps={{ disabled: command.uncertain }}
      cancelButtonProps={{ disabled: command.pending }}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      {command.error && <Alert type="error" showIcon title={command.error} />}
      <PlanningRecovery
        projectId={projectId}
        operation="plans.rename"
        command={command}
        schema={planReceiptSchema}
        onRecovered={() => {
          void onSaved().then(onClose);
        }}
      />
      <Form
        form={form}
        layout="vertical"
        onFinish={async (values: { name: string }) => {
          if (!plan) return;
          const receipt = await command.run(
            'plans.rename',
            plan.id,
            '修改计划名称',
            (commandId) =>
              api(
                `/projects/${projectId}/plans/${plan.id}/name`,
                {
                  method: 'PUT',
                  body: renamePlanInputSchema.parse({
                    commandId,
                    rowVersion: plan.rowVersion,
                    basePlanRevisionId: plan.planRevisionId,
                    name: values.name,
                  }),
                },
                planReceiptSchema,
              ),
          );
          if (receipt) {
            await onSaved();
            onClose();
          }
        }}
      >
        <Form.Item
          name="name"
          label="计划名称"
          rules={[
            {
              required: true,
              whitespace: true,
              max: 200,
              message: '请输入不超过200字的计划名称。',
            },
          ]}
        >
          <Input
            maxLength={200}
            disabled={command.pending || command.uncertain}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function PlanEditor({
  projectId,
  kind,
  plan,
  handoff,
  open,
  onClose,
  onSaved,
}: {
  projectId: string;
  kind: 'UI' | 'API';
  plan: Plan | null;
  handoff: PlanHandoff | null;
  open: boolean;
  onClose: () => void;
  onSaved: (plan: Plan) => Promise<void>;
}) {
  const [form] = Form.useForm<{
    name: string;
    environmentId: string;
    productBuild: string;
    requirementVersionId: string;
  }>();
  const [assets, setAssets] = useState<(Asset | ApiProjectAsset)[]>([]);
  const [eligibility, setEligibility] = useState<
    z.infer<typeof uiPlanEligibilitySchema>['items']
  >([]);
  const [apiQualifications, setApiQualifications] = useState<
    z.infer<typeof apiRegressionQualificationListSchema>['qualifications']
  >([]);
  const [navigation, setNavigation] = useState<Navigation>({
    requirements: [],
  });
  const [environments, setEnvironments] = useState<TestConfigurationView[]>([]);
  const [caseIds, setCaseIds] = useState<string[]>([]);
  const [refreshCaseIds, setRefreshCaseIds] = useState<string[]>([]);
  const [excludedHandoff, setExcludedHandoff] = useState<string[]>([]);
  const [missingEnvironment, setMissingEnvironment] = useState(false);
  const [caseVisible, setCaseVisible] = useState(50);
  const [loading, setLoading] = useState(false);
  const command = usePlanningCommand(
    projectId,
    open ? `${projectId}:${kind}:${plan?.id ?? 'new'}` : null,
  );
  const pending = command.pending,
    locked = pending || command.uncertain;
  const [error, setError] = useState<string>();
  const [discard, setDiscard] = useState(false);
  const initialFields = useRef('');
  const initialCaseIds = useRef<string[]>([]);
  const selectedVersion: string | undefined = Form.useWatch(
    'requirementVersionId',
    form,
  );
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    form.resetFields();
    setError(undefined);
    setDiscard(false);
    setLoading(true);
    setExcludedHandoff([]);
    setMissingEnvironment(false);
    setRefreshCaseIds([]);
    setCaseVisible(50);
    form.setFieldsValue({
      name: plan?.name ?? handoff?.copy?.name ?? '',
      productBuild: plan?.productBuild ?? handoff?.copy?.productBuild ?? '',
      ...(plan
        ? { environmentId: plan.environmentId }
        : handoff?.copy
          ? { environmentId: handoff.copy.environmentId }
          : {}),
      ...(plan?.kind === 'UI'
        ? { requirementVersionId: plan.requirementVersionId }
        : {}),
    });
    initialFields.current = JSON.stringify(form.getFieldsValue(true));
    initialCaseIds.current = plan?.items.map((item) => item.caseId) ?? [];
    setCaseIds(initialCaseIds.current);
    void Promise.all([
      kind === 'UI'
        ? api(
            `/projects/${projectId}/assets?kind=UI`,
            { signal: controller.signal },
            assetListSchema,
          ).then((result) => result.assets)
        : api(
            `/projects/${projectId}/api-automation`,
            {
              method: 'POST',
              readOnly: true,
              body: { op: 'list' },
              signal: controller.signal,
            },
            apiAutomationListSchema,
          ).then((result) => [...result.scenarios, ...result.cases]),
      api(
        `/projects/${projectId}/assets/navigation?kind=${kind}`,
        { signal: controller.signal },
        assetNavigationSchema,
      ),
      api(
        `/projects/${projectId}/test-configuration?kind=environment`,
        { signal: controller.signal },
        testConfigurationListSchema,
      ),
      kind === 'UI'
        ? api(
            `/projects/${projectId}/plans/ui-eligibility`,
            { signal: controller.signal },
            uiPlanEligibilitySchema,
          )
        : Promise.resolve({ items: [] }),
      kind === 'API'
        ? api(
            `/projects/${projectId}/api-executions/regression-qualifications`,
            { signal: controller.signal },
            apiRegressionQualificationListSchema,
          )
        : Promise.resolve({ qualifications: [] }),
    ])
      .then(([data, map, configs, qualified, apiQualified]) => {
        if (!controller.signal.aborted) {
          setAssets(data);
          if (
            handoff?.copy &&
            !configs.configurations.some(
              (entry) =>
                entry.id === handoff.copy?.environmentId &&
                entry.content.kind === 'environment' &&
                entry.content.active,
            )
          ) {
            form.setFieldValue('environmentId', undefined);
            setMissingEnvironment(true);
          }
          setNavigation(map);
          setEnvironments(configs.configurations);
          setEligibility(qualified.items);
          setApiQualifications(apiQualified.qualifications);
          if (!plan && handoff?.kind === kind) {
            const candidates = handoff.caseIds.flatMap((id) => {
              const item = data.find((asset) => asset.id === id);
              return item?.targetType === 'case' && !item.removedAt
                ? [item]
                : [];
            });
            const versionId =
              handoff.versionId ??
              candidates[0]?.requirementBasis?.currentVersionId;
            if (
              kind === 'UI' &&
              versionId &&
              map.requirements.some(
                (req) => !req.archived && req.currentVersionId === versionId,
              )
            )
              form.setFieldValue('requirementVersionId', versionId);
            const expected = new Map(
              handoff.approvalBasis.map(({ caseId, approvalSnapshotId }) => [
                caseId,
                approvalSnapshotId,
              ]),
            );
            const current = new Map(
              qualified.items.map((entry) => [entry.caseId, entry]),
            );
            const selected = candidates.filter((item) =>
              kind === 'UI'
                ? form.getFieldValue('requirementVersionId') === versionId &&
                  item.requirementBasis?.currentVersionId === versionId &&
                  current.get(item.id)?.eligible === true &&
                  current.get(item.id)?.approvedRevisionId ===
                    item.revisionId &&
                  current.get(item.id)?.approvalSnapshotId ===
                    expected.get(item.id)
                : apiQualified.qualifications.some(
                    (entry) => entry.caseId === item.id,
                  ),
            );
            initialCaseIds.current = selected.map((item) => item.id);
            initialFields.current = JSON.stringify(form.getFieldsValue(true));
            setCaseIds(initialCaseIds.current);
            const included = new Set(initialCaseIds.current);
            const byId = new Map(candidates.map((item) => [item.id, item]));
            setExcludedHandoff(
              handoff.caseIds
                .filter((id) => !included.has(id))
                .map((id) => {
                  const candidate = byId.get(id);
                  const reason = !candidate
                    ? '已移除或不可用'
                    : kind === 'API'
                      ? '没有可回归版本'
                      : form.getFieldValue('requirementVersionId') !==
                            versionId ||
                          candidate.requirementBasis?.currentVersionId !==
                            versionId
                        ? '当前需求版本已变化或已归档'
                        : !current.get(id)?.eligible
                          ? '缺少执行资格'
                          : '原批准修订已变化';
                  return [businessNumber(id, ''), candidate?.title, reason]
                    .filter(Boolean)
                    .join(' · ');
                }),
            );
          }
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(describeError(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, plan, handoff, projectId, kind, form]);
  function requestClose() {
    if (pending) return;
    if (
      refreshCaseIds.length ||
      JSON.stringify(form.getFieldsValue(true)) !== initialFields.current ||
      caseIds.length !== initialCaseIds.current.length ||
      caseIds.some((id) => !initialCaseIds.current.includes(id))
    )
      setDiscard(true);
    else onClose();
  }
  async function save(values: {
    name: string;
    environmentId: string;
    productBuild: string;
    requirementVersionId: string;
  }) {
    setError(undefined);
    const receipt = await command.run(
      plan ? 'plans.revise' : 'plans.create',
      plan?.id ?? null,
      plan ? '修改计划范围' : '新建计划',
      async (key) => {
        const approvalBasis =
          kind === 'UI'
            ? caseIds.flatMap((caseId) => {
                const approvalSnapshotId =
                  (!upgrading && !refreshCaseIds.includes(caseId)
                    ? originalApprovals.get(caseId)
                    : undefined) ?? eligibleUi.get(caseId)?.approvalSnapshotId;
                return approvalSnapshotId
                  ? [{ caseId, approvalSnapshotId }]
                  : [];
              })
            : [];
        const input = {
          commandId: key,
          kind,
          name: values.name,
          environmentId: values.environmentId,
          productBuild: values.productBuild?.trim() || null,
          caseIds,
          ...(approvalBasis.length ? { approvalBasis } : {}),
          ...(kind === 'UI'
            ? { requirementVersionId: values.requirementVersionId }
            : {}),
        };
        const body = plan
          ? revisePlanInputSchema.parse({
              ...input,
              rowVersion: plan.rowVersion,
              basePlanRevisionId: plan.planRevisionId,
              ...(refreshCaseIds.length ? { refreshCaseIds } : {}),
            })
          : createPlanInputSchema.parse(input);
        return api(
          `/projects/${projectId}/plans${plan ? `/${plan.id}` : ''}`,
          { method: plan ? 'PUT' : 'POST', body },
          planReceiptSchema,
        );
      },
    );
    if (receipt) {
      await onSaved(receipt.plan);
      onClose();
    }
  }
  const existingUiVersion =
    plan?.kind === 'UI' ? plan.requirementVersionId : undefined;
  const planRequirement = navigation.requirements.find((requirement) =>
    requirement.versions.some((version) => version.id === existingUiVersion),
  );
  const upgrading = Boolean(
    existingUiVersion &&
    selectedVersion &&
    existingUiVersion !== selectedVersion,
  );
  const oldMaterial = Boolean(
    planRequirement &&
    selectedVersion &&
    planRequirement.currentVersionId !== selectedVersion,
  );
  const cases = assets.filter(
    (asset) =>
      asset.targetType === 'case' &&
      !asset.removedAt &&
      (kind === 'API' ||
        asset.requirementBasis?.currentVersionId === selectedVersion ||
        (oldMaterial &&
          planRequirement?.id === asset.requirementBasis?.requirementId)),
  );
  const originalIds = new Set(plan?.items.map((item) => item.caseId));
  const originalApprovals = new Map(
    plan?.kind === 'UI'
      ? plan.items.map((item) => [item.caseId, item.approvalSnapshotId])
      : [],
  );
  const eligibleUi = new Map(eligibility.map((item) => [item.caseId, item]));
  const handedOffApprovals = new Map(
    handoff?.approvalBasis.map(({ caseId, approvalSnapshotId }) => [
      caseId,
      approvalSnapshotId,
    ]),
  );
  const apiReady = new Map(
    apiQualifications.map((item) => [item.caseId, item]),
  );
  const requirementNames = new Map(
    navigation.requirements.flatMap((requirement) =>
      requirement.versions.map((version) => [
        version.id,
        `${requirement.title} · v${version.versionNo}`,
      ]),
    ),
  );
  const selectedMaterialNo = navigation.requirements
    .flatMap((requirement) => requirement.versions)
    .find((version) => version.id === selectedVersion)?.versionNo;
  function isEligible(asset: Asset | ApiProjectAsset) {
    if (kind === 'API') return apiReady.has(asset.id);
    const qualification = eligibleUi.get(asset.id);
    return (
      qualification?.eligible === true &&
      Boolean(qualification.approvalSnapshotId) &&
      qualification.approvedRevisionId === asset.revisionId &&
      (!handedOffApprovals.has(asset.id) ||
        handedOffApprovals.get(asset.id) === qualification.approvalSnapshotId)
    );
  }
  const namesById = new Map(assets.map((asset) => [asset.id, asset.title]));
  const pathOf = (asset: Asset | ApiProjectAsset) => {
    if (!('setId' in asset))
      return asset.parentId
        ? (namesById.get(asset.parentId) ?? '项目场景')
        : '独立单接口用例';
    return [
      namesById.get(asset.setId) ?? 'UI 用例集',
      asset.parentId && namesById.get(asset.parentId),
    ]
      .filter(Boolean)
      .join(' / ');
  };
  const groupByPath = new Map<string, typeof cases>();
  for (const asset of cases) {
    const key = JSON.stringify([
      'setId' in asset ? asset.setId : null,
      asset.parentId,
    ]);
    const group = groupByPath.get(key) ?? [];
    group.push(asset);
    groupByPath.set(key, group);
  }
  const groupedCases = [...groupByPath.values()].flat();
  const eligibleIds = new Set(
    cases.filter(isEligible).map((asset) => asset.id),
  );
  const selectedIds = new Set(caseIds);
  function selectEligible(invert: boolean) {
    const next = new Set(caseIds);
    for (const id of eligibleIds) {
      if (invert && next.has(id)) next.delete(id);
      else next.add(id);
    }
    setCaseIds([...next]);
    setRefreshCaseIds((current) => current.filter((id) => next.has(id)));
  }
  const invalidSelection = caseIds.some(
    (id) =>
      (upgrading || !originalIds.has(id) || refreshCaseIds.includes(id)) &&
      (kind === 'UI' ? !eligibleIds.has(id) : !apiReady.has(id)),
  );
  return (
    <>
      <Modal
        title={
          handoff?.copy
            ? '复制计划'
            : `${plan ? '主动更新' : '新建'} ${kind === 'UI' ? 'UI 固定' : '接口逻辑用例'}计划`
        }
        open={open}
        zIndex={uiLayers.dialog}
        width={1030}
        rootClassName="plans-page planning-modal"
        classNames={{
          container: 'dialog wide',
          header: 'dialog-head',
          body: 'dialog-body',
          footer: 'dialog-foot',
        }}
        styles={{
          container: { padding: 0, maxHeight: '90vh' },
          body: { overflow: 'auto' },
          footer: { margin: 0 },
        }}
        onCancel={requestClose}
        closable={!pending}
        maskClosable={!pending}
        footer={
          <Space>
            <Button disabled={pending} onClick={requestClose}>
              取消
            </Button>
            <Button
              type="primary"
              disabled={
                loading ||
                !caseIds.length ||
                caseIds.length > 10000 ||
                command.uncertain ||
                oldMaterial ||
                invalidSelection
              }
              loading={pending}
              onClick={() => form.submit()}
            >
              {plan ? '保存范围' : '创建计划'}
            </Button>
          </Space>
        }
        destroyOnHidden
      >
        {handoff?.copy && (
          <Alert
            type="info"
            showIcon
            className="section-alert"
            title="另存为独立计划"
            description="仅带入当前仍可用的范围和环境。保存会新建计划，不会修改原计划或复制定时配置。"
          />
        )}
        {invalidSelection && !loading && (
          <Alert
            type="warning"
            showIcon
            className="section-alert"
            title="新增或待换版的用例缺少当前执行资格。"
          />
        )}
        {missingEnvironment && !loading && (
          <Alert
            type="warning"
            className="section-alert"
            title="原环境已停用或不可读取，请重新选择目标环境。"
          />
        )}
        {excludedHandoff.length > 0 && !loading && (
          <Alert
            type="warning"
            className="section-alert"
            title={`有 ${excludedHandoff.length} 条用例未带入，请核对范围。`}
            description={
              <details>
                <summary>查看原因</summary>
                {excludedHandoff.map((value, i) => (
                  <div key={i}>{value}</div>
                ))}
              </details>
            }
          />
        )}
        {(error || command.error) && (
          <Alert
            type="error"
            title={error || command.error}
            showIcon
            className="section-alert"
          />
        )}
        <PlanningRecovery
          projectId={projectId}
          operation={plan ? 'plans.revise' : 'plans.create'}
          command={command}
          schema={planReceiptSchema}
          onRecovered={(receipt) => {
            void onSaved(receipt.plan).then(onClose);
          }}
        />
        <Form<PlanFields>
          form={form}
          layout="vertical"
          onValuesChange={(changed: Partial<PlanFields>) => {
            if ('requirementVersionId' in changed) {
              setRefreshCaseIds([]);
              if (!plan) setCaseIds([]);
            }
          }}
          onFinish={(values: {
            name: string;
            environmentId: string;
            productBuild: string;
            requirementVersionId: string;
          }) => void save(values)}
        >
          <div className="formgrid mt">
            <Form.Item
              name="name"
              label="计划名称"
              rules={[{ required: true, whitespace: true, max: 200 }]}
            >
              <Input maxLength={200} disabled={locked} />
            </Form.Item>
            <Form.Item
              name="environmentId"
              label="目标环境"
              rules={[{ required: true, message: '请选择目标环境' }]}
            >
              <Select
                labelRender={businessOptionLabel}
                disabled={locked}
                options={environments
                  .filter(
                    (configuration) =>
                      configuration.content.kind === 'environment',
                  )
                  .map((configuration) => ({
                    value: configuration.id,
                    label: `${configuration.content.name}${'active' in configuration.content && !configuration.content.active ? '（已停用）' : ''}`,
                    disabled:
                      'active' in configuration.content &&
                      !configuration.content.active,
                  }))}
              />
            </Form.Item>
            {kind === 'UI' && (
              <Form.Item
                name="requirementVersionId"
                label="固定需求版本"
                rules={[{ required: true, message: '选择明确需求版本' }]}
              >
                <Select
                  labelRender={businessOptionLabel}
                  disabled={locked}
                  options={navigation.requirements
                    .filter(
                      (requirement) =>
                        !requirement.archived &&
                        (!plan || requirement.id === planRequirement?.id),
                    )
                    .flatMap((requirement) =>
                      requirement.versions
                        .filter(
                          (version) =>
                            version.id === requirement.currentVersionId ||
                            version.id === existingUiVersion,
                        )
                        .map((version) => ({
                          value: version.id,
                          label:
                            requirement.title +
                            ' · v' +
                            version.versionNo +
                            (version.id === requirement.currentVersionId
                              ? ' · 当前'
                              : ' · 原固定范围'),
                        })),
                    )}
                />
              </Form.Item>
            )}
            <Form.Item name="productBuild" label="被测版本/构建标识（可留空）">
              <Input maxLength={200} disabled={locked} />
            </Form.Item>
          </div>
        </Form>
        {oldMaterial && (
          <p className="caption">
            此计划引用旧资料。选择当前资料后，从原已选用例中核对并保存新范围。
          </p>
        )}
        <div className="row wrap night-plan-selection">
          <span role="status">已选择 {caseIds.length} 条用例。</span>
          {kind === 'UI' && (
            <>
              <Button
                size="small"
                disabled={locked || loading || !eligibleIds.size}
                onClick={() => selectEligible(false)}
              >
                全选
              </Button>
              <Button
                size="small"
                disabled={locked || loading || !eligibleIds.size}
                onClick={() => selectEligible(true)}
              >
                反选
              </Button>
              <small className="caption">
                对全部 {eligibleIds.size}{' '}
                条可选用例生效，保留已固定但不再可选的原修订。
              </small>
            </>
          )}
          {refreshCaseIds.length > 0 &&
            `其中 ${refreshCaseIds.length} 条将更新到当前批准修订。`}
        </div>
        <div className="mt" aria-busy={loading}>
          {loading && (
            <p className="caption" role="status">
              读取项目用例…
            </p>
          )}
          {groupedCases.slice(0, caseVisible).map((asset, index) => {
            const selected = selectedIds.has(asset.id),
              qualification = eligibleUi.get(asset.id),
              ready = apiReady.get(asset.id),
              eligible = eligibleIds.has(asset.id),
              unavailable = !eligible && !selected;
            const previous = groupedCases[index - 1];
            const originalApproval = originalApprovals.get(asset.id);
            const hasNewApproval =
              !upgrading &&
              eligible &&
              Boolean(qualification?.approvalSnapshotId) &&
              Boolean(originalApproval) &&
              qualification?.approvalSnapshotId !== originalApproval;
            return (
              <div key={asset.id}>
                {kind === 'UI' &&
                  (!previous ||
                    previous.parentId !== asset.parentId ||
                    ('setId' in asset &&
                      'setId' in previous &&
                      asset.setId !== previous.setId)) && (
                    <h4 className="night-case-path">{pathOf(asset)}</h4>
                  )}
                <label className="checkrow" key={asset.id}>
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={locked || unavailable}
                    onChange={(event) => {
                      setCaseIds(
                        event.target.checked
                          ? [...caseIds, asset.id]
                          : caseIds.filter((id) => id !== asset.id),
                      );
                      if (!event.target.checked)
                        setRefreshCaseIds((current) =>
                          current.filter((id) => id !== asset.id),
                        );
                    }}
                  />
                  <span className="grow">
                    {businessNumber(asset.id, '')} {asset.title}
                    <small>
                      {kind === 'API' && pathOf(asset)}{' '}
                      {kind === 'API' &&
                      asset.requirementVersionId &&
                      requirementNames.has(asset.requirementVersionId)
                        ? `· ${requirementNames.get(asset.requirementVersionId)} `
                        : ''}
                      {kind === 'UI' &&
                        selectedMaterialNo &&
                        asset.requirementBasis &&
                        asset.requirementBasis.basisVersionId !==
                          selectedVersion && (
                          <>
                            {' '}
                            · 编写依据 v{
                              asset.requirementBasis.basisVersionNo
                            }{' '}
                            · 本轮 v{selectedMaterialNo}
                          </>
                        )}
                      {(kind === 'API' ||
                        (selectedMaterialNo &&
                          asset.requirementBasis &&
                          asset.requirementBasis.basisVersionId !==
                            selectedVersion)) &&
                        ' · '}
                      {kind === 'UI'
                        ? originalApproval && selected && !upgrading
                          ? qualification?.approvedRevisionId ===
                              asset.revisionId &&
                            qualification?.approvalSnapshotId ===
                              originalApproval
                            ? `已固定批准版本 r${asset.revisionNo}`
                            : '已固定批准版本'
                          : 'reviewState' in asset &&
                            reviewLabels[asset.reviewState]
                        : ready
                          ? `可回归 r${ready.revisionNo}`
                          : '暂无可回归版本'}
                      {kind === 'UI' &&
                        !eligible &&
                        (!originalApproval || !selected || upgrading) && (
                          <span role="status">
                            {' '}
                            ·{' '}
                            {qualification?.reasons.join('；') ||
                              '资格尚未核实。'}
                          </span>
                        )}
                    </small>
                  </span>
                  <span className="badge">
                    {kind === 'UI' &&
                    selected &&
                    originalIds.has(asset.id) &&
                    !upgrading
                      ? refreshCaseIds.includes(asset.id)
                        ? '更新修订'
                        : '保留原修订'
                      : selected && eligible && kind === 'UI'
                        ? `固定 r${asset.revisionNo}`
                        : eligible
                          ? '可选择'
                          : '暂不可新选'}
                  </span>
                </label>
                {kind === 'UI' &&
                  hasNewApproval &&
                  selected &&
                  originalIds.has(asset.id) && (
                    <Checkbox
                      checked={refreshCaseIds.includes(asset.id)}
                      disabled={locked}
                      onChange={(event) => {
                        setRefreshCaseIds((ids) =>
                          event.target.checked
                            ? [...ids, asset.id]
                            : ids.filter((id) => id !== asset.id),
                        );
                      }}
                    >
                      更新到当前已批准版本 r{asset.revisionNo}
                    </Checkbox>
                  )}
              </div>
            );
          })}
          {!loading && !cases.length && (
            <p className="caption">
              {kind === 'UI' && !selectedVersion
                ? '请选择明确需求版本后查看用例。'
                : '当前条件下没有可选用例。'}
            </p>
          )}
          {cases.length > caseVisible && (
            <button
              className="btn small mt"
              onClick={() => setCaseVisible((count) => count + 50)}
            >
              显示更多用例（{caseVisible} / {cases.length}）
            </button>
          )}
        </div>
        {caseIds
          .filter((id) => !cases.some((item) => item.id === id))
          .map((id) => (
            <label className="checkrow mt" key={id}>
              <input
                type="checkbox"
                checked
                disabled={locked}
                onChange={() => {
                  setCaseIds(caseIds.filter((item) => item !== id));
                }}
              />
              <span>
                历史或已失效引用 · {businessReference(id)}
                <small>
                  保留已有选择；请明确取消或重新选择，不能静默删项。
                </small>
              </span>
            </label>
          ))}
      </Modal>
      <Modal
        title="计划有未保存的选择"
        width={610}
        rootClassName="plans-page planning-modal"
        classNames={{
          container: 'dialog',
          header: 'dialog-head',
          body: 'dialog-body',
          footer: 'dialog-foot',
        }}
        styles={{ container: { padding: 0 }, footer: { margin: 0 } }}
        open={discard}
        zIndex={uiLayers.confirmation}
        onCancel={() => setDiscard(false)}
        footer={
          <Space>
            <Button onClick={() => setDiscard(false)}>继续编辑</Button>
            <Button
              danger
              onClick={() => {
                setDiscard(false);
                onClose();
              }}
            >
              放弃修改
            </Button>
            <Button
              type="primary"
              disabled={command.uncertain}
              onClick={() => {
                setDiscard(false);
                form.submit();
              }}
            >
              保存
            </Button>
          </Space>
        }
      />
    </>
  );
}

function PlanLifecycleDialog({
  projectId,
  userId,
  plan,
  action,
  onClose,
  onSaved,
}: {
  projectId: string;
  userId: string;
  plan: Plan;
  action: 'archive' | 'restore' | 'delete';
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const command = usePlanningCommand(
    projectId,
    `${userId}:plan-lifecycle:${action}:${plan.id}`,
    userId,
  );
  const [impact, setImpact] =
    useState<z.infer<typeof planImpactPreviewSchema>>();
  const [loading, setLoading] = useState(action !== 'restore');
  const [lookupError, setLookupError] = useState('');
  useEffect(() => {
    if (action === 'restore') {
      setImpact(undefined);
      setLoading(false);
      setLookupError('');
      return;
    }
    const abort = new AbortController();
    setLoading(true);
    void api(
      `/projects/${projectId}/plans/${plan.id}/impact`,
      { signal: abort.signal },
      planImpactPreviewSchema,
    )
      .then((result) => {
        if (!abort.signal.aborted) setImpact(result);
      })
      .catch((error) => {
        if (!abort.signal.aborted) setLookupError(describeError(error));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [action, plan.id, projectId]);
  const operation =
    action === 'delete'
      ? 'plans.delete'
      : action === 'archive'
        ? 'plans.archive'
        : 'plans.restore';
  const canRun =
    action === 'restore' ||
    (action === 'archive'
      ? Boolean(impact?.canArchive)
      : Boolean(impact?.canDelete));
  async function submit() {
    if (!canRun) return;
    const result = await command.run(
      operation,
      plan.id,
      action === 'delete'
        ? '删除空计划'
        : action === 'archive'
          ? '归档测试计划'
          : '恢复测试计划',
      async (commandId) => {
        if (action === 'delete' && impact)
          return api(
            `/projects/${projectId}/plans/${plan.id}/delete`,
            {
              method: 'POST',
              body: {
                commandId,
                rowVersion: plan.rowVersion,
                scopeDigest: impact.scopeDigest,
              },
            },
            z.object({
              planId: z.uuid(),
              deletedAt: z.iso.datetime(),
              historyRetained: z.literal(true),
            }),
          );
        return api(
          `/projects/${projectId}/plans/${plan.id}/${action}`,
          {
            method: 'POST',
            body: { commandId, rowVersion: plan.rowVersion },
          },
          planReceiptSchema,
        );
      },
    );
    if (result) {
      await onSaved();
      onClose();
    }
  }
  return (
    <Modal
      open
      title={
        action === 'archive'
          ? `归档计划 · ${plan.name}`
          : action === 'restore'
            ? `恢复计划 · ${plan.name}`
            : `删除计划 · ${plan.name}`
      }
      width={610}
      onCancel={() => {
        if (!command.pending) onClose();
      }}
      closable={!command.pending}
      keyboard={!command.pending}
      maskClosable={!command.pending}
      footer={
        <Space>
          <Button disabled={command.pending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            danger={action !== 'restore'}
            loading={command.pending}
            disabled={!canRun || command.uncertain}
            onClick={() => void submit()}
          >
            {action === 'archive'
              ? '归档计划'
              : action === 'restore'
                ? '恢复计划'
                : '删除空计划'}
          </Button>
        </Space>
      }
    >
      {command.error && <Alert type="error" showIcon title={command.error} />}
      {lookupError && <Alert type="error" showIcon title={lookupError} />}
      {loading && <p className="caption">正在核对计划影响…</p>}
      {action === 'restore' ? (
        <p>恢复后计划重新进入进行中列表，可继续编辑和执行。</p>
      ) : (
        impact && (
          <>
            <Alert
              type={canRun ? 'warning' : 'error'}
              showIcon
              title={
                action === 'archive'
                  ? canRun
                    ? '归档后计划只读，已有运行和报告继续保留。'
                    : '计划仍有活动执行或定时任务，不能归档。'
                  : canRun
                    ? '这是从未运行且没有定时历史的计划，可以删除。'
                    : '计划已有运行、请求或定时历史，只能归档。'
              }
              description={impact.blockers.join('；') || undefined}
            />
            <Space wrap className="section-alert">
              <Tag>修订 {impact.revisionCount}</Tag>
              <Tag>运行 {impact.runCount}</Tag>
              <Tag>请求 {impact.requestCount}</Tag>
              <Tag>定时 {impact.scheduleCount}</Tag>
            </Space>
          </>
        )
      )}
      {action === 'delete' ? (
        <PlanningRecovery
          projectId={projectId}
          operation={operation}
          command={command}
          schema={z.object({
            planId: z.uuid(),
            deletedAt: z.iso.datetime(),
            historyRetained: z.literal(true),
          })}
          onRecovered={() => void onSaved()}
        />
      ) : (
        <PlanningRecovery
          projectId={projectId}
          operation={operation}
          command={command}
          schema={planReceiptSchema}
          onRecovered={() => void onSaved()}
        />
      )}
    </Modal>
  );
}

export function PlansPage({
  project,
  userId,
}: {
  project: Project;
  userId: string;
}) {
  const { message } = App.useApp();
  const [handoff, setHandoff] = useState(() => readPlanHandoff(project.id));
  const [kind, setKind] = useState<'UI' | 'API'>(() => handoff?.kind ?? 'UI');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [plans, setPlans] = useState<z.infer<typeof planPageEntrySchema>[]>([]);
  const [creatorNames, setCreatorNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const controller = new AbortController();
    setCreatorNames({});
    if (project)
      void api(
        `/projects/${project.id}/requirements/eligible-participants`,
        { signal: controller.signal },
        requirementEligibleParticipantsSchema,
      )
        .then((response) => {
          if (!controller.signal.aborted)
            setCreatorNames(
              Object.fromEntries(
                response.users.map((user) => [user.id, user.displayName]),
              ),
            );
        })
        .catch(() => {
          /* Names are optional; the immutable creator ID remains available. */
        });
    return () => controller.abort();
  }, [project.id, userId]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [scheduleError, setScheduleError] = useState('');
  const [environments, setEnvironments] = useState<TestConfigurationView[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [composing, setComposing] = useState(false);
  useEffect(() => {
    if (composing) return;
    const timer = window.setTimeout(() => {
      if (search.trim() !== query) {
        setPage(1);
        setQuery(search.trim());
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, composing, query]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [renaming, setRenaming] = useState<Plan | null>(null);
  const [lifecycle, setLifecycle] = useState<{
    plan: Plan;
    action: 'archive' | 'restore' | 'delete';
  } | null>(null);
  const [detail, setDetail] = useState<PlanDetail | null>(null);
  const [historyFirst, setHistoryFirst] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [uiScope, setUiScope] = useState<UiScope | null>(null);
  const [scopeError, setScopeError] = useState<string>();
  const [planFeedback, setPlanFeedback] = useState<{
    plan: Plan;
    created: boolean;
    refreshed: boolean;
  }>();
  const [copied, markCopied] = useCopyFeedback();
  const [preview, setPreview] = useState<StartPreview | null>(null);
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  const [overlapConfirmed, setOverlapConfirmed] = useState(false);
  const [queue, setQueue] = useState<QueueReceipt | null>(null);
  const [queueError, setQueueError] = useState<string>();
  const [pending, setPending] = useState(false);
  const queueCommand = usePlanningCommand(
    project.id,
    preview ? `${project.id}:queue:${preview.previewId}` : null,
    userId,
  );
  const unresolved = usePlanningPending(project.id, userId);
  const tester = Boolean(userId && project.roles.includes('tester'));
  const listGeneration = useRef(0);
  const detailGeneration = useRef(0);
  const detailTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onHashChange = () => {
      const linked = readPlanHandoff(project.id);
      setHandoff(linked);
      if (linked) {
        setPage(1);
        setKind(linked.kind);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [project.id]);
  async function load(signal?: AbortSignal, afterWrite = false) {
    const generation = ++listGeneration.current;
    setLoading(true);
    setError(undefined);
    const params = new URLSearchParams({
      kind,
      search: query,
      offset: String((page - 1) * pageSize),
      limit: String(pageSize),
      includeArchived: String(includeArchived),
    });
    try {
      const [result, scheduleResult, configurationResult] =
        await Promise.allSettled([
          api(
            `/projects/${project.id}/plans?${params}`,
            signal ? { signal } : {},
            planListPageSchema,
          ),
          kind === 'API'
            ? api(
                `/projects/${project.id}/schedules`,
                signal ? { signal } : {},
                scheduleListSchema,
              )
            : Promise.resolve({ schedules: [] }),
          api(
            `/projects/${project.id}/test-configuration?kind=environment`,
            signal ? { signal } : {},
            testConfigurationListSchema,
          ),
        ]);
      if (!signal?.aborted && generation === listGeneration.current) {
        if (result.status === 'fulfilled') {
          if (
            page > 1 &&
            !result.value.plans.length &&
            result.value.total <= (page - 1) * pageSize
          ) {
            setPage(Math.max(1, Math.ceil(result.value.total / pageSize)));
            return false;
          }
          setPlans(result.value.plans);
          setTotal(result.value.total);
        } else if (!afterWrite) {
          setPlans([]);
          setTotal(0);
          setError(describeError(result.reason));
        }
        if (scheduleResult.status === 'fulfilled') {
          setSchedules(scheduleResult.value.schedules);
          setScheduleError('');
        } else {
          setSchedules([]);
          setScheduleError(describeError(scheduleResult.reason));
        }
        if (configurationResult.status === 'fulfilled')
          setEnvironments(configurationResult.value.configurations);
        else setEnvironments([]);
        return result.status === 'fulfilled';
      }
    } catch (err) {
      if (
        !afterWrite &&
        !signal?.aborted &&
        generation === listGeneration.current
      ) {
        setPlans([]);
        setTotal(0);
        setError(describeError(err));
      }
    } finally {
      if (!signal?.aborted && generation === listGeneration.current)
        setLoading(false);
    }
    return false;
  }
  useEffect(() => {
    const controller = new AbortController();
    setPlans([]);
    setSchedules([]);
    setScheduleError('');
    setEnvironments([]);
    setDetail(null);
    setPlanFeedback(undefined);
    setPreview(null);
    setUiScope(null);
    setEditorOpen(false);
    detailGeneration.current += 1;
    setDetailLoading(false);
    setPending(false);
    return () => {
      controller.abort();
      detailGeneration.current += 1;
    };
  }, [project.id, kind]);
  useEffect(() => {
    const controller = new AbortController();
    setPlans([]);
    setTotal(0);
    void load(controller.signal);
    return () => controller.abort();
  }, [project.id, kind, query, includeArchived, page, pageSize]);
  useEffect(() => {
    if (
      !tester ||
      !handoff ||
      handoff.kind !== kind ||
      unresolved.some((entry) => entry.targetId === null)
    )
      return;
    setEditing(null);
    setEditorOpen(true);
  }, [tester, handoff, kind]);
  useEffect(() => {
    const openLinkedPlan = () => {
      const [path, params] = routeLocation.hash.split('?');
      const query = new URLSearchParams(params);
      const planId = idSchema.safeParse(query.get('planId'));
      if (
        path !== '#plans' ||
        query.get('projectId') !== project.id ||
        !planId.success
      )
        return;
      const targetKind = query.get('kind') === 'API' ? 'API' : 'UI';
      if (targetKind !== kind) {
        setKind(targetKind);
        return;
      }
      query.delete('planId');
      routeLocation.replaceState(window.history.state, '', '#plans?' + query);
      void inspect({ id: planId.data });
    };
    openLinkedPlan();
    window.addEventListener('hashchange', openLinkedPlan);
    return () => window.removeEventListener('hashchange', openLinkedPlan);
  }, [project.id, kind]);
  async function inspect(
    plan: Pick<Plan, 'id'>,
    history = false,
  ): Promise<boolean> {
    setHistoryFirst(history);
    const generation = ++detailGeneration.current;
    setDetail(null);
    setDetailLoading(true);
    setScopeError(undefined);
    setUiScope(null);
    try {
      const result = await api(
        `/projects/${project.id}/plans/${plan.id}`,
        {},
        planDetailSchema,
      );
      if (generation !== detailGeneration.current) return false;
      setDetail(result);
      return true;
    } catch (err) {
      if (generation === detailGeneration.current) setError(describeError(err));
      return false;
    } finally {
      if (generation === detailGeneration.current) setDetailLoading(false);
    }
  }
  async function fixedScope(plan: Plan, revisionId = plan.planRevisionId) {
    if (plan.kind !== 'UI') return;
    const generation = detailGeneration.current;
    setPending(true);
    setUiScope(null);
    document
      .querySelector('.night-plan-detail .ant-drawer-body')
      ?.scrollTo(0, 0);
    setScopeError(undefined);
    try {
      const result = await api(
        `/projects/${project.id}/plans/${plan.id}/ui-scope?planRevisionId=${revisionId}`,
        {},
        uiPlanScopeSchema,
      );
      if (generation === detailGeneration.current) setUiScope(result);
    } catch (err) {
      if (generation === detailGeneration.current)
        setScopeError(describeError(err));
    } finally {
      if (generation === detailGeneration.current) setPending(false);
    }
  }
  async function prepare(plan: Plan) {
    if (plan.kind !== 'API') return;
    const generation = ++detailGeneration.current;
    setDetail(null);
    setDetailLoading(false);
    setPending(true);
    setQueueError(undefined);
    setQueue(null);
    try {
      const result = await api(
        `/projects/${project.id}/plans/${plan.id}/api-start-previews`,
        {
          method: 'POST',
          body: {
            commandId: crypto.randomUUID(),
            planRevisionId: plan.planRevisionId,
            source: 'manual',
          },
        },
        apiStartPreviewSchema,
      );
      if (generation !== detailGeneration.current) return;
      setPreview(result);
      setSelectedCaseIds(
        result.items.every((item) => item.eligible)
          ? result.items.map((item) => item.caseId)
          : [],
      );
      setOverlapConfirmed(false);
    } catch (err) {
      if (generation === detailGeneration.current) setError(describeError(err));
    } finally {
      if (generation === detailGeneration.current) setPending(false);
    }
  }
  async function exportFixedScope() {
    if (!uiScope) return;
    const generation = detailGeneration.current;
    setPending(true);
    setScopeError(undefined);
    try {
      const current = await api(
        `/projects/${project.id}/plans/${uiScope.plan.id}/ui-scope?planRevisionId=${uiScope.plan.planRevisionId}`,
        {},
        uiPlanScopeSchema,
      );
      if (generation !== detailGeneration.current) return;
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(current, null, 2)], {
          type: 'application/json;charset=utf-8',
        }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `AITestHub-UI-plan-${businessReference(current.plan.planRevisionId, 'scope')}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (generation === detailGeneration.current)
        setScopeError(describeError(error));
    } finally {
      if (generation === detailGeneration.current) setPending(false);
    }
  }
  async function submit() {
    if (!preview) return;
    setPending(true);
    setQueueError(undefined);
    try {
      const value = await queueCommand.run(
        'api-runs.queue',
        preview.planId,
        '提交接口回归请求',
        (key) =>
          api(
            `/projects/${project.id}/plans/${preview.planId}/api-requests`,
            {
              method: 'POST',
              body: {
                commandId: key,
                previewId: preview.previewId,
                scopeDigest: preview.scopeDigest,
                selectedCaseIds,
                confirmedExistingRunIds: overlapConfirmed
                  ? preview.existingRunIds
                  : [],
                confirmedExistingRequestIds: overlapConfirmed
                  ? preview.existingRequestIds
                  : [],
              },
            },
            apiQueueReceiptSchema,
          ),
      );
      if (value) setQueue(value);
    } catch (err) {
      setQueueError(describeError(err));
    } finally {
      setPending(false);
    }
  }
  async function refreshRequest() {
    if (!queue) return;
    try {
      setQueue(
        await api(
          `/projects/${project.id}/plans/api-requests/${queue.request.id}`,
          {},
          apiQueueReceiptSchema,
        ),
      );
    } catch (err) {
      setQueueError(describeError(err));
    }
  }
  const overlap = Boolean(
    preview &&
    (preview.existingRunIds.length || preview.existingRequestIds.length),
  );
  const createPending = unresolved.some((item) => item.targetId === null);
  const currentPlanFeedback =
    planFeedback?.plan.projectId === project.id &&
    planFeedback.plan.kind === kind
      ? planFeedback
      : undefined;
  useEffect(() => {
    if (!currentPlanFeedback?.refreshed) return;
    const timer = window.setTimeout(
      () =>
        setPlanFeedback((previous) =>
          previous === currentPlanFeedback ? undefined : previous,
        ),
      6000,
    );
    return () => window.clearTimeout(timer);
  }, [currentPlanFeedback]);
  const viewedPlan = uiScope?.plan ?? detail?.plan;
  const viewedRequirements = plans.find(
    (plan) => plan.planRevisionId === viewedPlan?.planRevisionId,
  )?.requirements;
  const viewedRevision = detail?.revisions.find(
    (rev) => rev.id === viewedPlan?.planRevisionId,
  );
  const currentRevision = detail?.revisions.find(
    (rev) => rev.id === detail.plan.planRevisionId,
  );
  const scopeGuide = uiScope
    ? `AITestHub 本地 UI 执行范围
平台：${window.location.origin}
项目 ${businessReference(project.id)}
计划 ${businessReference(uiScope.plan.id)}
固定计划修订 ${businessReference(uiScope.plan.planRevisionId)}
请通过官方 MCP 当前权限领取此固定范围，核对环境后由本地 UI 执行 Skill 与 Ego 执行并回传。保留真实观察与证据，未知副作用先核实，不重复提交。`
    : '';
  const historyTable = detail && (
    <section className="night-plan-history">
      <Typography.Title level={5}>不可变修订记录</Typography.Title>
      <Table
        size="small"
        rowKey="id"
        pagination={nightTablePagination(detail.revisions.length)}
        dataSource={detail.revisions}
        columns={[
          {
            title: '修订',
            dataIndex: 'revisionNo',
            render: (value: number) => `r${value}`,
          },
          {
            title: '保存时间',
            dataIndex: 'createdAt',
            render: (value: string) => <BeijingTime value={value} />,
          },
          ...(detail.plan.kind === 'UI' && tester
            ? [
                {
                  title: '固定范围',
                  render: (_: unknown, item: { id: string }) => (
                    <Button
                      disabled={pending}
                      onClick={() => {
                        setHistoryFirst(false);
                        void fixedScope(detail.plan, item.id);
                      }}
                    >
                      查看此修订
                    </Button>
                  ),
                },
              ]
            : []),
        ]}
      />
    </section>
  );
  function openNewPlan() {
    setHandoff(null);
    setEditing(null);
    setEditorOpen(true);
  }
  return (
    <PlanningActorContext.Provider value={userId ?? null}>
      <PageHeading
        primaryLayout
        title="测试计划"
        actions={
          tester && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={createPending}
              onClick={openNewPlan}
            >
              新建计划
            </Button>
          )
        }
      />
      <div
        className={`night-delivery-toolbar ${search || includeArchived ? '' : 'night-default-filters'}`}
      >
        <div className="segmented mb" role="tablist" aria-label="计划类型">
          {(['UI', 'API'] as const).map((value) => (
            <button
              type="button"
              role="tab"
              aria-selected={kind === value}
              className={`tab ${kind === value ? 'active' : ''}`}
              key={value}
              onClick={() => {
                setHandoff(null);
                setPage(1);
                setKind(value);
              }}
            >
              {value === 'UI' ? 'UI 自主测试' : '接口回归'}
            </button>
          ))}
        </div>
        <ResultFilters
          fullWidth
          search={{
            label: '搜索测试计划',
            placeholder: '搜索计划、需求、场景、用例或编号',
            value: search,
            onChange: setSearch,
            onCompositionChange: setComposing,
          }}
          onReset={() => {
            setSearch('');
            setPage(1);
            setQuery('');
            setIncludeArchived(false);
          }}
        >
          <Select
            aria-label="计划状态"
            className="night-plan-filter"
            value={includeArchived ? 'all' : 'current'}
            options={[
              { value: 'current', label: '当前计划' },
              { value: 'all', label: '含已归档' },
            ]}
            onChange={(value) => {
              setPage(1);
              setIncludeArchived(value === 'all');
            }}
          />
        </ResultFilters>
      </div>
      <PlanningPendingBanner
        projectId={project.id}
        onRecovered={() => void load()}
      />
      {currentPlanFeedback && (
        <Space wrap className="section-alert">
          <span role="status">
            {currentPlanFeedback.refreshed
              ? `${currentPlanFeedback.created ? '计划已创建' : '计划范围已保存'} · ${currentPlanFeedback.plan.name}`
              : '计划已保存，列表暂未刷新。'}
          </span>
          {currentPlanFeedback.refreshed ? (
            <Button
              type="link"
              onClick={(event) => {
                detailTrigger.current = event.currentTarget;
                void inspect(currentPlanFeedback.plan);
              }}
            >
              查看计划
            </Button>
          ) : (
            <Button
              type="link"
              onClick={() =>
                void load(undefined, true).then((refreshed) => {
                  if (refreshed)
                    setPlanFeedback({ ...currentPlanFeedback, refreshed });
                })
              }
            >
              刷新列表
            </Button>
          )}
        </Space>
      )}
      {scheduleError && (
        <Alert
          className="section-alert"
          type="warning"
          showIcon
          title={`定时状态未能读取：${scheduleError}`}
          action={
            <Button loading={loading} onClick={() => void load()}>
              重新读取
            </Button>
          }
        />
      )}
      {!plans.length &&
        (!currentPlanFeedback || currentPlanFeedback.refreshed) && (
          <section className="card mb">
            {loading ? (
              <ResultListState state="loading" title="正在读取测试计划" />
            ) : error ? (
              <ResultListState
                state="error"
                title="测试计划读取失败"
                description={error}
                action={<Button onClick={() => void load()}>重新读取</Button>}
              />
            ) : query ? (
              <ResultListState
                state="no-match"
                title="没有匹配的测试计划"
                description={noMatchingResultsHint}
              />
            ) : (
              <ResultListState
                state="empty"
                title="暂无测试计划"
                description={
                  tester && !createPending ? '可从右上角新建计划。' : undefined
                }
              />
            )}
          </section>
        )}
      {plans.length > 0 && (
        <section className="card night-plans">
          <div className="night-plan-row night-list-head">
            <span>计划名称 · 共 {total} 条</span>
            <span>执行环境</span>
            <span>用例范围</span>
            <span>{kind === 'API' ? '回归资格' : '修订策略'}</span>
            <span>操作</span>
          </div>
          {plans.map((plan) => {
            const locked = unresolved.some((item) => item.targetId === plan.id);
            const archived = Boolean(plan.archivedAt);
            const environment = plan.environmentName;
            const requirements = plan.requirements.map(
              (entry) => `${entry.number || entry.title} · v${entry.versionNo}`,
            );
            return (
              <article className="night-plan-entry" key={plan.id}>
                <div className="night-plan-row">
                  <div>
                    <h2>
                      <button
                        type="button"
                        className="night-name night-short-label"
                        title={plan.name}
                        onClick={(event) => {
                          detailTrigger.current = event.currentTarget;
                          void inspect(plan);
                        }}
                      >
                        {plan.name}
                      </button>
                    </h2>
                    <small className="night-plan-byline">
                      <b>r{plan.revisionNo}</b> ·
                      <span title={creatorNames[plan.createdBy] ?? '无权查看'}>
                        {creatorNames[plan.createdBy] ?? '名称暂不可读取'}
                      </span>{' '}
                      · <BeijingTime value={plan.createdAt} />
                    </small>
                  </div>
                  <div>
                    <span
                      className="night-short-label night-plan-environment"
                      title={environment ?? undefined}
                    >
                      {environment || '名称暂不可读取'}
                    </span>
                    {plan.productBuild && (
                      <small
                        className="night-short-label"
                        title={plan.productBuild}
                      >
                        构建 {plan.productBuild}
                      </small>
                    )}
                  </div>
                  <div>
                    <strong>{plan.items.length} 条</strong>
                    {!!requirements.length && (
                      <small
                        className="night-short-label"
                        title={requirements.join('、')}
                      >
                        {requirements.length === 1
                          ? requirements[0]
                          : `${requirements.length} 个需求版本`}
                      </small>
                    )}
                  </div>
                  <div>
                    {archived && <StatusTag tone="warning">已归档</StatusTag>}
                    <span
                      className={
                        plan.kind === 'UI' ? 'night-plan-fixed' : undefined
                      }
                    >
                      {plan.kind === 'UI'
                        ? '固定已审版本'
                        : '开始时取最新可回归'}
                    </span>
                  </div>
                  <div className="night-plan-actions">
                    <Button
                      size="small"
                      type="link"
                      onClick={(event) => {
                        detailTrigger.current = event.currentTarget;
                        void inspect(plan);
                      }}
                    >
                      详情
                    </Button>
                    {plan.kind === 'UI' ? (
                      <Button
                        className="night-start-plan"
                        icon={<AppIcon name="share" />}
                        size="small"
                        disabled={!tester || pending || locked || archived}
                        onClick={(event) => {
                          detailTrigger.current = event.currentTarget;
                          void inspect(plan).then((opened) => {
                            if (opened) void fixedScope(plan);
                          });
                        }}
                      >
                        在本地 AI 发起
                      </Button>
                    ) : (
                      <Button
                        className="night-start-plan"
                        size="small"
                        disabled={!tester || pending || locked || archived}
                        onClick={() => void prepare(plan)}
                      >
                        运行
                      </Button>
                    )}
                    <Dropdown
                      trigger={['click']}
                      classNames={{ root: 'compact-action-menu' }}
                      menu={{
                        items: [
                          { key: 'history', label: '版本历史' },
                          {
                            key: 'edit',
                            label: '编辑范围',
                            disabled: !tester || locked || archived,
                          },
                          {
                            key: 'rename',
                            label: '改名',
                            disabled: !tester || locked || archived,
                          },
                          {
                            key: 'copy',
                            label: '复制',
                            disabled: !tester || locked || createPending,
                          },
                          {
                            key: 'archive',
                            label: archived ? '恢复' : '归档',
                            disabled: !tester || locked,
                          },
                          {
                            key: 'delete',
                            label: '删除',
                            danger: true,
                            disabled: !tester || locked,
                          },
                        ],
                        onClick: ({ key }) => {
                          if (key === 'history') {
                            void inspect(plan, true);
                            return;
                          }
                          if (!tester || locked) return;
                          if (key === 'copy' && !createPending) {
                            setEditing(null);
                            setHandoff({
                              kind: plan.kind,
                              caseIds: plan.items.map((item) => item.caseId),
                              versionId:
                                plan.kind === 'UI'
                                  ? plan.requirementVersionId
                                  : undefined,
                              approvalBasis:
                                plan.kind === 'UI' ? plan.items : [],
                              copy: {
                                name: plan.name.slice(0, 195) + ' · 副本',
                                environmentId: plan.environmentId,
                                productBuild: plan.productBuild,
                              },
                            });
                            setEditorOpen(true);
                          }
                          if (key === 'edit' && !archived) {
                            setHandoff(null);
                            setEditing(plan);
                            setEditorOpen(true);
                          }
                          if (key === 'rename' && !archived) setRenaming(plan);
                          if (key === 'archive')
                            setLifecycle({
                              plan,
                              action: archived ? 'restore' : 'archive',
                            });
                          if (key === 'delete')
                            setLifecycle({ plan, action: 'delete' });
                        },
                      }}
                    >
                      <Button
                        aria-label={plan.name + ' · 更多操作'}
                        title="更多操作"
                        type="text"
                        size="small"
                        icon={<AppIcon name="more" />}
                      />
                    </Dropdown>
                  </div>
                </div>
                {plan.kind === 'API' && !scheduleError && (
                  <div className="night-plan-schedule">
                    {' '}
                    <PlanScheduleSection
                      projectId={project.id}
                      plan={plan}
                      schedule={
                        schedules.find((item) => item.planId === plan.id) ??
                        null
                      }
                      tester={tester}
                      environments={environments}
                      locked={locked || archived}
                      onSaved={async () => {
                        await load();
                      }}
                    />
                  </div>
                )}
              </article>
            );
          })}
          <QueryPagination
            page={page}
            pageSize={pageSize}
            total={total}
            unit="条计划"
            onChange={(next, size) => {
              setPage(next);
              setPageSize(size);
            }}
          />
        </section>
      )}
      <PlanEditor
        projectId={project.id}
        kind={kind}
        plan={editing}
        handoff={handoff}
        open={editorOpen}
        onClose={() => {
          setEditorOpen(false);
          setHandoff(null);
        }}
        onSaved={async (plan) => {
          const refreshed = await load(undefined, true);
          setPlanFeedback({ plan, created: !editing, refreshed });
        }}
      />
      <PlanNameEditor
        projectId={project.id}
        plan={renaming}
        onClose={() => setRenaming(null)}
        onSaved={async () => {
          await load();
        }}
      />
      {lifecycle && (
        <PlanLifecycleDialog
          projectId={project.id}
          userId={userId}
          plan={lifecycle.plan}
          action={lifecycle.action}
          onClose={() => setLifecycle(null)}
          onSaved={async () => {
            await load();
          }}
        />
      )}
      <DetailDrawer
        className="night-plan-detail"
        title={viewedPlan?.name ?? '计划详情'}
        meta={
          viewedPlan &&
          `${viewedPlan.kind === 'UI' ? 'UI 自主测试' : '接口回归'} · ${viewedPlan.items.length} 条用例`
        }
        open={detail !== null || detailLoading}
        returnFocusRef={detailTrigger}
        footer={
          uiScope &&
          tester && (
            <Space wrap>
              <Button
                disabled={pending}
                onClick={() => void exportFixedScope()}
              >
                导出固定范围
              </Button>
              <Button
                type="primary"
                disabled={pending}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(scopeGuide);
                    markCopied(uiScope.plan.planRevisionId);
                  } catch {
                    message.error('剪贴板不可用，请手动复制上方的范围指引。');
                  }
                }}
              >
                {copied === uiScope.plan.planRevisionId
                  ? '已复制'
                  : '复制本地范围指引'}
              </Button>
            </Space>
          )
        }
        onClose={() => {
          detailGeneration.current += 1;
          setDetailLoading(false);
          setPending(false);
          setDetail(null);
          setUiScope(null);
        }}
      >
        {detailLoading && <p role="status">正在读取计划…</p>}
        {detail && viewedPlan && (
          <>
            {historyFirst && historyTable}
            {scopeError && (
              <Alert
                type="error"
                showIcon
                title={scopeError}
                className="section-alert"
              />
            )}
            {uiScope && (
              <section className="night-local-guide">
                <b>
                  本地执行指引 · 固定计划修订{' '}
                  {viewedRevision
                    ? 'r' + viewedRevision.revisionNo
                    : '编号见下方'}
                </b>
                {detail.plan.planRevisionId !== uiScope.plan.planRevisionId && (
                  <p>
                    正在查看历史修订。当前计划为{' '}
                    {currentRevision
                      ? 'r' + currentRevision.revisionNo
                      : '另一修订'}
                    。
                  </p>
                )}
                <p>
                  复制范围指引，交给本地 AI 通过官方 MCP
                  领取本次固定范围。核对环境后由本地 Skill 与 Ego 执行并回传。
                </p>
                <details>
                  <summary>查看完整指引</summary>
                  <p className="preserve-lines">{scopeGuide}</p>
                </details>
              </section>
            )}
            <Descriptions
              size="small"
              column={1}
              items={[
                ...(!uiScope
                  ? [
                      {
                        key: 'revision',
                        label: '当前计划修订',
                        children: viewedRevision
                          ? 'r' + viewedRevision.revisionNo
                          : '暂无修订号',
                      },
                    ]
                  : []),
                {
                  key: 'environment',
                  label: viewedPlan.kind === 'UI' ? '固定环境' : '逻辑引用环境',
                  children:
                    uiScope?.scope.environment.content.name ??
                    detail.display.environmentName ??
                    '名称当前不可读取',
                },
                ...(viewedRequirements?.length
                  ? [
                      {
                        key: 'versions',
                        label: '关联需求版本',
                        children: viewedRequirements.map((entry) => (
                          <div key={entry.id}>
                            {entry.number && entry.number + ' · '}
                            {entry.title} · v{entry.versionNo}
                          </div>
                        )),
                      },
                    ]
                  : []),
                ...(viewedPlan.productBuild
                  ? [
                      {
                        key: 'product',
                        label: '被测版本',
                        children: viewedPlan.productBuild,
                      },
                    ]
                  : []),
              ]}
            />
            <h3>用例范围 · {viewedPlan.items.length} 条</h3>
            <ol className="night-fixed-cases">
              {(uiScope
                ? uiScope.scope.items.map((item) => ({
                    caseId: item.caseId,
                    title: item.content.title,
                    scenario: item.scenario?.title,
                    version: item.directory?.versionNo,
                  }))
                : detail.display.cases.map((item) => ({
                    caseId: item.caseId,
                    title: item.title,
                    scenario: undefined,
                    version: undefined,
                  }))
              ).map((item) => (
                <li key={item.caseId}>
                  <button
                    type="button"
                    className="night-name"
                    title={item.title ?? undefined}
                    onClick={() => {
                      const page =
                        viewedPlan.kind === 'API' ? 'api-regression' : 'cases';
                      routeLocation.hash = `${page}?${new URLSearchParams({ projectId: project.id, kind: viewedPlan.kind, assetId: item.caseId })}`;
                    }}
                  >
                    {businessNumber(item.caseId, '')}{' '}
                    {item.title ?? '历史用例（名称当前不可读取）'}
                  </button>
                  {item.scenario && (
                    <small className="caption">
                      {item.scenario}
                      {item.version ? ' · v' + item.version : ''}
                    </small>
                  )}
                </li>
              ))}
            </ol>
            {!uiScope && (
              <details className="caption mt">
                <summary>业务编号</summary>
                <div>
                  计划编号{' '}
                  <Typography.Text copyable code>
                    {businessReference(detail.plan.id)}
                  </Typography.Text>
                </div>
                <div>
                  计划修订编号{' '}
                  <Typography.Text copyable code>
                    {businessReference(detail.plan.planRevisionId)}
                  </Typography.Text>
                </div>
                <div>
                  环境编号{' '}
                  <Typography.Text copyable code>
                    {businessReference(detail.plan.environmentId)}
                  </Typography.Text>
                </div>
                {detail.display.cases.map((item) => (
                  <div key={item.caseId}>
                    {item.title ?? '历史用例'}{' '}
                    <Typography.Text copyable code>
                      {businessReference(item.caseId)}
                    </Typography.Text>
                    {item.approvalSnapshotId && (
                      <>
                        {' '}
                        · 批准快照{' '}
                        <Typography.Text copyable code>
                          {businessReference(item.approvalSnapshotId)}
                        </Typography.Text>
                      </>
                    )}
                  </div>
                ))}
              </details>
            )}
            {uiScope && (
              <details className="caption mt">
                <summary>固定范围业务编号</summary>
                <div>
                  计划修订编号{' '}
                  <Typography.Text copyable code>
                    {businessReference(uiScope.plan.planRevisionId)}
                  </Typography.Text>
                </div>
                {uiScope.scope.items.map((item) => (
                  <div key={item.caseId}>
                    {item.content.title}
                    {' · 批准快照 '}
                    <Typography.Text copyable code>
                      {businessReference(item.approvalSnapshotId)}
                    </Typography.Text>
                  </div>
                ))}
              </details>
            )}
            {!historyFirst && historyTable}
          </>
        )}
      </DetailDrawer>
      <Modal
        title="接口开始前预览"
        zIndex={uiLayers.dialog}
        open={preview !== null}
        width={1030}
        rootClassName="plans-page planning-modal"
        classNames={{
          container: 'dialog wide',
          header: 'dialog-head',
          body: 'dialog-body',
          footer: 'dialog-foot',
        }}
        styles={{
          container: { padding: 0, maxHeight: '90vh' },
          body: { overflow: 'auto' },
          footer: { margin: 0 },
        }}
        onCancel={() => {
          if (!pending) setPreview(null);
        }}
        footer={
          <Space>
            <Button disabled={pending} onClick={() => setPreview(null)}>
              关闭
            </Button>
            {!queue && (
              <Button
                type="primary"
                disabled={
                  queueCommand.uncertain ||
                  !selectedCaseIds.length ||
                  (overlap && !overlapConfirmed)
                }
                loading={pending}
                onClick={() => void submit()}
              >
                明确提交所选有效范围
              </Button>
            )}
          </Space>
        }
        destroyOnHidden
      >
        {(queueError || queueCommand.error) && (
          <Alert
            type="error"
            title={queueError || queueCommand.error}
            showIcon
          />
        )}
        <PlanningRecovery
          projectId={project.id}
          operation="api-runs.queue"
          command={queueCommand}
          schema={apiQueueReceiptSchema}
          onRecovered={setQueue}
        />
        {preview && (
          <>
            <Typography.Paragraph>
              预览 {preview.items.length} 条；有效{' '}
              {preview.items.filter((item) => item.eligible).length} 条；缺口{' '}
              {preview.items.filter((item) => !item.eligible).length}{' '}
              条；已明确选择 {selectedCaseIds.length} 条。
            </Typography.Paragraph>
            {preview.items.some((item) => !item.eligible) && (
              <Alert
                className="section-alert"
                type="warning"
                showIcon
                title="存在缺口，未自动选择有效子集。请手动选择需要提交的有效用例。"
              />
            )}
            <Table
              rowKey="caseId"
              size="small"
              dataSource={preview.items}
              pagination={nightTablePagination(preview.items.length)}
              rowSelection={{
                selectedRowKeys: selectedCaseIds,
                onChange: (keys: Key[]) => setSelectedCaseIds(keys.map(String)),
                getCheckboxProps: (item) => ({
                  disabled:
                    pending ||
                    queueCommand.uncertain ||
                    !item.eligible ||
                    Boolean(queue),
                }),
              }}
              columns={[
                {
                  title: '用例',
                  render: (_, item) =>
                    [businessNumber(item.caseId, ''), item.title]
                      .filter(Boolean)
                      .join(' · '),
                },
                {
                  title: '当前资格',
                  render: (_, item) => (
                    <Tag color={item.eligible ? 'green' : 'gold'}>
                      {item.eligible ? '当前有效' : '存在缺口'}
                    </Tag>
                  ),
                },
                {
                  title: '完整缺口',
                  render: (_, item) =>
                    item.reasons.length
                      ? item.reasons.map((reason) => (
                          <Typography.Paragraph
                            key={`${reason.code}:${reason.message}`}
                          >
                            {humanText(reason.message)}
                          </Typography.Paragraph>
                        ))
                      : '无已知缺口',
                },
              ]}
            />
            {overlap && (
              <Alert
                className="section-alert"
                type="warning"
                showIcon
                title="此计划存在重叠轮次或排队请求"
                description={
                  <>
                    <Typography.Paragraph>
                      现有轮次{' '}
                      {preview.existingRunIds
                        .map((id) => businessNumber(id))
                        .join('、') || '无'}
                      <br />
                      排队请求{' '}
                      {preview.existingRequestIds
                        .map((id) => businessNumber(id))
                        .join('、') || '无'}
                    </Typography.Paragraph>
                    <Checkbox
                      checked={overlapConfirmed}
                      disabled={
                        pending || queueCommand.uncertain || Boolean(queue)
                      }
                      onChange={(event) =>
                        setOverlapConfirmed(event.target.checked)
                      }
                    >
                      已核对上述编号，仍明确并行提交本轮
                    </Checkbox>
                  </>
                }
              />
            )}
            {queue && (
              <Alert
                className="section-alert"
                type="info"
                showIcon
                title={`平台实际请求状态：${queue.request.state}`}
                description={
                  <Space direction="vertical">
                    <Typography.Text>
                      请求 {businessNumber(queue.request.id)} · 执行轮次{' '}
                      {businessNumber(queue.request.runId, '尚未产生')}
                    </Typography.Text>
                    {queue.request.reasonCode && (
                      <Typography.Text>
                        {queue.request.reasonCode}
                      </Typography.Text>
                    )}
                    {queue.request.state === 'queued' && (
                      <Typography.Text>
                        正在排队，尚未开始执行。
                      </Typography.Text>
                    )}
                    <Button onClick={() => void refreshRequest()}>
                      刷新原请求状态
                    </Button>
                  </Space>
                }
              />
            )}
          </>
        )}
      </Modal>
    </PlanningActorContext.Provider>
  );
}
