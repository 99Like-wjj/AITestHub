import { businessOptionLabel } from './business-numbers';
import { EditorDrawer } from './editor-drawer';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Empty, Input, Select, Skeleton, Space } from 'antd';
import { CloseOutlined, PlusOutlined } from '@ant-design/icons';
import type { z } from 'zod';
import {
  assetDirectoryContentSchema,
  assetDirectoryPreviewSchema,
  assetDirectoryProposalSchema,
  type AssetDirectory,
  type AssetDirectoryScope,
} from '../../../packages/contracts/src/asset-directory';
import { api, describeError, isUncertainMutationError } from './api';
import './asset-directory-editor.css';

type Preview = z.infer<typeof assetDirectoryPreviewSchema>;
type Props = AssetDirectoryScope & {
  projectId: string;
  userId: string;
  title: string;
  moduleId?: string | undefined;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};
const noGroups: AssetDirectory = { modules: [], assignments: [] };

function previewScope(
  url: string,
  scope: AssetDirectoryScope,
  content: AssetDirectory,
  signal?: AbortSignal,
) {
  const body = assetDirectoryProposalSchema.parse({
    ...scope,
    modules: content.modules,
    assignments: content.assignments,
  });
  return api(
    url + '-preview',
    { method: 'POST', readOnly: true, body, ...(signal ? { signal } : {}) },
    assetDirectoryPreviewSchema,
  );
}

function orderIndependent({ modules, assignments }: AssetDirectory) {
  return JSON.stringify([
    modules.map(({ id, title }) => [id, title]).sort(),
    assignments
      .map(({ scenarioId, moduleId }) => [scenarioId, moduleId])
      .sort(),
  ]);
}

export function AssetDirectoryEditor({
  projectId,
  userId,
  kind,
  requirementVersionId,
  moduleId,
  title,
  onClose,
  onSaved,
}: Props) {
  const [initial, setInitial] = useState<Preview>();
  const [draft, setDraft] = useState<AssetDirectory>(noGroups);
  const [review, setReview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [reload, setReload] = useState(0);
  const [discard, setDiscard] = useState(false);
  const [updated, setUpdated] = useState(false);
  const ref = useRef(false);
  const writing = useRef(false);
  const url = '/projects/' + projectId + '/assets/directory';
  const recoveryKey = [
    'ath:directory',
    userId,
    projectId,
    kind,
    requirementVersionId,
  ].join(':');
  const [checked, setChecked] = useState(false);
  const [unknown, setUnknown] = useState(() => {
    try {
      return localStorage.getItem(recoveryKey);
    } catch {
      return null;
    }
  });
  const scope = { kind, requirementVersionId };
  const loading = !initial && !error;
  useEffect(() => {
    ref.current = true;
    const controller = new AbortController();
    // A read-only ungrouped proposal returns all scenes, including those hidden by current filters.
    void previewScope(
      url,
      { kind, requirementVersionId },
      noGroups,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setInitial(data);
        setDraft(data.current);
        setChecked(Boolean(unknown));
        setReview(undefined);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(describeError(e));
      });
    return () => {
      ref.current = false;
      controller.abort();
    };
  }, [url, kind, requirementVersionId, reload]);

  const dirty =
    !!initial && orderIndependent(initial.current) !== orderIndependent(draft);
  function requestClose() {
    if (busy || writing.current) return;
    if (dirty && !unknown && !updated) setDiscard(true);
    else onClose();
  }
  function forget() {
    if (localStorage.getItem(recoveryKey) === unknown)
      localStorage.removeItem(recoveryKey);
    setUnknown(null);
  }
  function reloadDirectory() {
    if (unknown) {
      try {
        forget();
      } catch {
        setError('无法更新本次操作的核对记录。');
        return;
      }
    }
    setInitial(undefined);
    setError(undefined);
    setReview(undefined);
    setReload((n) => n + 1);
  }
  async function preview() {
    if (!initial || busy || unknown || !dirty) return;
    const names = draft.modules.map((m) => m.title.trim().toLowerCase());
    if (
      names.length &&
      (names.length < 2 ||
        names.some((n) => !n) ||
        new Set(names).size !== names.length)
    )
      return setError('请保留至少两个不同名称的模块，或取消模块分组。');
    if (
      names.length &&
      (draft.assignments.length !== initial.scenarios.length ||
        draft.modules.some(
          (m) => !draft.assignments.some((a) => a.moduleId === m.id),
        ))
    )
      return setError('请为每个场景选择一个模块，每个模块至少包含一个场景。');
    setBusy(true);
    setError(undefined);
    try {
      const result = await previewScope(url, scope, draft);
      if (!ref.current) return;
      if (
        orderIndependent(result.current) !==
          orderIndependent(initial.current) ||
        JSON.stringify(result.scenarios) !== JSON.stringify(initial.scenarios)
      )
        return setError('目录或场景已变更，请关闭后重新打开核对。');
      setReview(result);
    } catch (e) {
      if (ref.current) setError(describeError(e));
    } finally {
      if (ref.current) setBusy(false);
    }
  }
  async function save() {
    if (!review || busy || writing.current || unknown || updated) return;
    writing.current = true;
    setBusy(true);
    setError(undefined);
    const commandId = crypto.randomUUID();
    try {
      let recorded = false;
      try {
        if (localStorage.getItem(recoveryKey)) {
          setUnknown(localStorage.getItem(recoveryKey));
          setReview(undefined);
          setDraft(initial?.current ?? noGroups);
          return;
        }
        localStorage.setItem(recoveryKey, commandId);
        recorded = true;
        const result = await api(
          url,
          {
            method: 'POST',
            body: { ...review.proposal, digest: review.digest, commandId },
          },
          assetDirectoryContentSchema,
        );
        if (orderIndependent(result) !== orderIndependent(review.proposal)) {
          setUnknown(commandId);
          setReview(undefined);
          setDraft(initial?.current ?? noGroups);
          setError('保存回执与预览内容不一致，请核对当前目录。');
          return;
        }
        if (localStorage.getItem(recoveryKey) === commandId)
          localStorage.removeItem(recoveryKey);
      } catch (e) {
        if (recorded && isUncertainMutationError(e)) {
          setUnknown(commandId);
          setReview(undefined);
          setDraft(initial?.current ?? noGroups);
        } else if (recorded) {
          try {
            if (localStorage.getItem(recoveryKey) === commandId)
              localStorage.removeItem(recoveryKey);
          } catch {
            setUnknown(commandId);
          }
          setReview(undefined);
        }
        setError(
          recorded ? describeError(e) : '无法保留本次操作编号，尚未发送。',
        );
        return;
      }
      if (!ref.current) return;
      setUpdated(true);
      await onSaved();
      if (ref.current) onClose();
    } catch (e) {
      if (ref.current)
        setError('已保存，刷新目录时遇到问题。' + describeError(e));
    } finally {
      writing.current = false;
      if (ref.current) setBusy(false);
    }
  }
  const modules = review?.proposal.modules ?? draft.modules;
  const assigned = new Map(
    (review?.proposal.assignments ?? draft.assignments).map((x) => [
      x.scenarioId,
      x.moduleId,
    ]),
  );
  const prior = new Map(
    initial?.current.assignments.map((x) => [x.scenarioId, x.moduleId]),
  );
  const labels = new Map(initial?.current.modules.map((x) => [x.id, x.title]));
  const nextLabels = new Map(modules.map((x) => [x.id, x.title]));
  const readOnly = !!unknown || !!review || updated;
  return (
    <EditorDrawer
      open
      width={590}
      title={'模块分组 · ' + title}
      className="asset-module-editor"
      onCancel={requestClose}
      closable={!busy}
      mask={{ closable: !busy }}
      keyboard={!busy}
      footer={
        discard ? (
          <Space>
            <Button onClick={() => setDiscard(false)}>继续编辑</Button>
            <Button danger onClick={onClose}>
              放弃修改
            </Button>
          </Space>
        ) : (
          <>
            <Button disabled={busy} onClick={requestClose}>
              关闭
            </Button>
            {unknown && initial && checked ? (
              <Button onClick={reloadDirectory}>已核对，重新读取目录</Button>
            ) : updated ? null : !initial && error ? (
              <Button onClick={reloadDirectory}>重新读取</Button>
            ) : review ? (
              <>
                <Button disabled={busy} onClick={() => setReview(undefined)}>
                  返回修改
                </Button>
                <Button
                  loading={busy}
                  type="primary"
                  onClick={() => void save()}
                >
                  确认保存
                </Button>
              </>
            ) : (
              !unknown && (
                <Button
                  type="primary"
                  disabled={!dirty}
                  loading={busy}
                  onClick={() => void preview()}
                >
                  预览分组
                </Button>
              )
            )}
          </>
        )
      }
    >
      {discard && (
        <Alert type="warning" title="有未保存的分组调整，确认放弃？" />
      )}
      {error && <Alert type="error" showIcon title={error} />}
      {unknown && (
        <Alert
          type="warning"
          showIcon
          title="上次保存的结果待核对"
          description={
            <>
              <p>原提交编号 {unknown}。请核对现有目录，避免重复提交。</p>
              <Button
                size="small"
                onClick={() => {
                  setReview(undefined);
                  setError(undefined);
                  setInitial(undefined);
                  setReload((n) => n + 1);
                }}
              >
                只读刷新目录
              </Button>
            </>
          }
        />
      )}
      {loading ? (
        <Skeleton active />
      ) : (
        initial && (
          <>
            <div className="asset-module-caption">
              <span>
                {kind === 'UI' ? 'UI 用例' : '接口用例'} ·{' '}
                {initial.scenarios.length} 个场景
              </span>
              {!readOnly && (
                <Space>
                  <Button
                    size="small"
                    onClick={() => setDraft(noGroups)}
                    disabled={busy || !modules.length}
                  >
                    取消分组
                  </Button>
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    disabled={
                      busy ||
                      modules.length >= Math.min(initial.scenarios.length, 100)
                    }
                    onClick={() =>
                      setDraft({
                        ...draft,
                        modules: [
                          ...modules,
                          { id: crypto.randomUUID(), title: '' },
                        ],
                      })
                    }
                  >
                    新增模块
                  </Button>
                </Space>
              )}
            </div>
            {review && !unknown ? (
              <p>
                请核对每个场景的原归属和新归属，保存后不改变已冻结的执行范围。
              </p>
            ) : (
              <p>
                一个模块时直接按场景组织。分组时，每个场景只归入一个模块，至少需要两个非空模块。
              </p>
            )}
            {!readOnly && (
              <div className="asset-module-names">
                {modules.map((m, index) => (
                  <div key={m.id}>
                    <Input
                      aria-label={'模块名称 ' + (index + 1)}
                      placeholder="模块名称"
                      value={m.title}
                      maxLength={200}
                      autoFocus={moduleId === m.id}
                      disabled={busy}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          modules: modules.map((o) =>
                            o.id === m.id
                              ? { ...o, title: event.target.value }
                              : o,
                          ),
                        })
                      }
                    />
                    <Button
                      type="text"
                      icon={<CloseOutlined />}
                      aria-label={'移除模块 ' + m.title}
                      disabled={busy}
                      onClick={() =>
                        setDraft({
                          modules: modules.filter((o) => o.id !== m.id),
                          assignments: draft.assignments.filter(
                            (a) => a.moduleId !== m.id,
                          ),
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            )}
            {initial.scenarios.length ? (
              <div className="asset-module-list">
                <div className="asset-module-row">
                  <strong>场景</strong>
                  <strong>原归属</strong>
                  <strong>{unknown ? '当前目录' : '调整后'}</strong>
                </div>
                {initial.scenarios.map((sc) => (
                  <div className="asset-module-row" key={sc.id}>
                    <span>{sc.title}</span>
                    <span>
                      {labels.get(prior.get(sc.id) ?? '') ?? '直属需求'}
                    </span>
                    {readOnly || !modules.length ? (
                      <span>
                        {nextLabels.get(assigned.get(sc.id) ?? '') ??
                          '直属需求'}
                      </span>
                    ) : (
                      <Select
                        labelRender={businessOptionLabel}
                        aria-label={'所属模块 · ' + sc.title}
                        value={assigned.get(sc.id) ?? null}
                        placeholder="请选择模块"
                        disabled={busy}
                        options={modules.map((m, i) => ({
                          value: m.id,
                          label: m.title || '未命名模块 ' + (i + 1),
                        }))}
                        onChange={(id: string) =>
                          setDraft({
                            ...draft,
                            assignments: [
                              ...draft.assignments.filter(
                                (a) => a.scenarioId !== sc.id,
                              ),
                              { scenarioId: sc.id, moduleId: id },
                            ],
                          })
                        }
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <Empty description="请先在此需求下新增场景。" />
            )}
          </>
        )
      )}
    </EditorDrawer>
  );
}
