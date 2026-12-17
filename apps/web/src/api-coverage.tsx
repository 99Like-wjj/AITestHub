import { businessOptionLabel, publicLink } from './business-numbers';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Select, Space, Table } from 'antd';
import type { z } from 'zod';
import type { ApiProjectCase } from '../../../packages/contracts/src/api-automation';
import { apiRegressionQualificationListSchema } from '../../../packages/contracts/src/api-execution';
import { EditorDrawer } from './editor-drawer';
import { nightTablePagination } from './table-pagination';
import {
  executionRecordListSchema,
  reportDetailSchema,
} from '../../../packages/contracts/src/ui-results';
import { api, describeError } from './api';

type RecordRow = z.infer<typeof executionRecordListSchema>['records'][number];
type Report = z.infer<typeof reportDetailSchema>['report'];

type Qualifications = z.infer<
  typeof apiRegressionQualificationListSchema
>['qualifications'];
type Owner = { id: string; title: string; versionIds: string[] };

export function useCaseQualifications(
  projectId: string,
  enabled: boolean,
  reload: number,
) {
  const [data, setData] = useState<Qualifications>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setData(undefined);
    setError(undefined);
    if (!enabled) return;
    const controller = new AbortController();
    void api(
      `/projects/${projectId}/api-executions/regression-qualifications`,
      { signal: controller.signal },
      apiRegressionQualificationListSchema,
    )
      .then((result) => {
        if (!controller.signal.aborted) setData(result.qualifications);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      });
    return () => controller.abort();
  }, [projectId, enabled, reload]);
  const byCase = useMemo(
    () => data && new Map(data.map((item) => [item.caseId, item])),
    [data],
  );
  return { byCase, error };
}

export function ApiCoverage({
  projectId,
  cases,
  owners,
  qualifications,
  onShow,
  onClose,
  pending,
  contextError,
}: {
  projectId: string;
  cases: readonly ApiProjectCase[];
  owners: readonly Owner[];
  qualifications: ReturnType<typeof useCaseQualifications>;
  onShow: (key: string) => void;
  onClose: () => void;
  pending: boolean;
  contextError: string | undefined;
}) {
  const [rounds, setRounds] = useState<RecordRow[]>([]);
  const [selected, setSelected] = useState<string>();
  const [report, setReport] = useState<Report>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void api(
      `/projects/${projectId}/execution-records?kind=API&source=formal&pageSize=50`,
      { signal: controller.signal },
      executionRecordListSchema,
    )
      .then((response) => {
        if (!controller.signal.aborted)
          setRounds(response.records.filter((row) => row.reportId));
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [projectId]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setError(undefined);
    setReport(undefined);
    void api(
      `/projects/${projectId}/reports/${selected}`,
      { signal: controller.signal },
      reportDetailSchema,
    )
      .then((response) => {
        if (controller.signal.aborted) return;
        if (
          response.report.id === selected &&
          response.report.facts.kind === 'API'
        )
          setReport(response.report);
        else setError('所选报告与接口轮次不匹配。');
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      });
    return () => controller.abort();
  }, [projectId, selected]);
  const currentReport = report?.id === selected ? report : undefined;
  const resultIds = new Set(
    currentReport?.facts.items.flatMap(({ result, scopeItem }) =>
      result && result.reportedOutcome !== 'notExecuted' && scopeItem.caseId
        ? [scopeItem.caseId]
        : [],
    ),
  );
  const groups = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; label: string; items: ApiProjectCase[] }
    >();
    const versions = new Map<string, string>();
    for (const owner of owners) {
      const key = 'requirement:' + owner.id;
      groups.set(key, { key, label: owner.title, items: [] });
      for (const version of owner.versionIds) versions.set(version, key);
    }
    for (const item of cases) {
      const key = item.requirementVersionId
        ? (versions.get(item.requirementVersionId) ?? 'unlinked')
        : item.parentId
          ? 'project-scenes'
          : 'single';
      const label =
        key === 'single'
          ? '单接口用例'
          : key === 'project-scenes'
            ? '项目场景'
            : '未取得需求名称';
      const group = groups.get(key) ?? { key, label, items: [] };
      group.items.push(item);
      groups.set(key, group);
    }
    return [...groups.values()];
  }, [cases, owners]);
  const qualified = (item: ApiProjectCase) =>
    qualifications.byCase?.get(item.id)?.revisionId === item.revisionId;
  return (
    <EditorDrawer
      open
      width={850}
      title="接口用例覆盖"
      onCancel={onClose}
      footer={<Button onClick={onClose}>关闭</Button>}
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <p className="caption">
          按当前搜索、标签和归档选项统计全项目用例。只统计当前修订的有效资格和已保留的调试通过记录。可选最近
          50 个正式轮次中已有报告的轮次，按用例 ID 核对结果，可能涉及其他修订。
        </p>
        {contextError && <Alert type="error" showIcon title={contextError} />}
        {qualifications.error && (
          <Alert type="warning" showIcon title={qualifications.error} />
        )}
        <Space wrap>
          <Select
            labelRender={businessOptionLabel}
            aria-label="覆盖矩阵的正式执行轮次"
            placeholder="选择正式回归轮次"
            style={{ minWidth: 235, maxWidth: '100%' }}
            loading={loading}
            allowClear
            value={selected}
            onChange={setSelected}
            options={rounds.flatMap((item) =>
              item.reportId
                ? [
                    {
                      value: item.reportId,
                      label: `${item.name} · ${item.environment.name} · ${item.createdAt.slice(0, 16).replace('T', ' ')}`,
                    },
                  ]
                : [],
            )}
          />
          {currentReport && (
            <Button
              href={publicLink(
                `/#reports?projectId=${projectId}&reportId=${currentReport.id}`,
              )}
            >
              查看选定轮次报告
            </Button>
          )}
        </Space>
        {error && <Alert type="error" title={error} showIcon />}
        {!contextError && (
          <Table
            size="small"
            rowKey="key"
            pagination={nightTablePagination(groups.length)}
            dataSource={pending ? [] : groups}
            loading={pending || Boolean(selected && !currentReport && !error)}
            locale={{ emptyText: '当前筛选没有关联用例。' }}
            columns={[
              {
                title: '需求或归属',
                render: (_, row) =>
                  row.key === 'unlinked' ? (
                    row.label
                  ) : (
                    <Button type="link" onClick={() => onShow(row.key)}>
                      {row.label}
                    </Button>
                  ),
              },
              { title: '已有用例', render: (_, row) => row.items.length },
              {
                title: '可回归',
                render: (_, row) =>
                  qualifications.byCase
                    ? row.items.filter(qualified).length
                    : '未获取',
              },
              {
                title: '调试通过（已保留）',
                render: (_, row) =>
                  qualifications.byCase
                    ? row.items.filter(
                        (item) =>
                          qualified(item) &&
                          qualifications.byCase?.get(item.id)?.source ===
                            'debugPassed',
                      ).length
                    : '未获取',
              },
              {
                title: '轮次证据',
                render: (_, row) =>
                  currentReport
                    ? `${row.items.filter((item) => resultIds.has(item.id)).length} 条有结果`
                    : '未选择轮次',
              },
            ]}
          />
        )}
      </Space>
    </EditorDrawer>
  );
}
