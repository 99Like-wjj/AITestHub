import {
  businessNumber,
  routeLocation,
  humanText,
  editableReferences,
} from './business-numbers';
import { useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Dropdown, Modal } from 'antd';
import { EditorDrawer } from './editor-drawer';
import { z } from 'zod';
import {
  knowledgeSpacesResponseSchema,
  knowledgeSpaceResponseSchema,
  knowledgeSpaceImpactSchema,
  knowledgeTreeResponseSchema,
  knowledgeEntryResponseSchema,
  knowledgeHistoryResponseSchema,
  knowledgeRestorePreviewSchema,
  knowledgeComparisonResponseSchema,
  knowledgeSelectionReceiptSchema,
  knowledgeSelectionHistorySchema,
  knowledgeChoiceSchema,
  knowledgeOperationStatusSchema,
  deleteKnowledgeEntryReceiptSchema,
  type KnowledgeIndexItem,
  type KnowledgeComparisonItem,
} from '../../../packages/contracts/src/knowledge';
import { idSchema } from '../../../packages/contracts/src/base';
import { api, ApiError, describeError } from './api';
import { useBusinessCommand } from './business-command';
import { uiLayers } from './ui-layers';
import { FilterToggle } from './filter-toggle';
import { RecoveryBlock } from './recovery-block';
import { AppIcon } from './app-icon';
import { PageHeading } from './page-heading';
import { ExplorerTree, type ExplorerNode } from './explorer-tree';
import { MarkdownDocumentPreview } from './markdown-document-preview';
import type { Project } from './types';
import {
  pinKnowledgeReference,
  emptyKnowledgeDraft,
  draftFromKnowledge,
  parseKnowledgeDraft,
  parseKnowledgeManifest,
  applyKnowledgeSelectionReceipt,
  type KnowledgeDraft,
} from './knowledge-helpers';

import { workspaceDrafts } from './workspace-drafts';
import { currentIdentityOwner } from './identity-context';
import { requestNavigation } from './navigation-guard';
import './night-assets.css';

type KSpace = z.infer<typeof knowledgeSpaceResponseSchema>['space'];
type SpaceFields = Pick<KSpace, 'id' | 'name' | 'description' | 'rowVersion'>;
type KNode = z.infer<typeof knowledgeTreeResponseSchema>['nodes'][number];
type EntryReply = z.infer<typeof knowledgeEntryResponseSchema>;
type History = z.infer<typeof knowledgeHistoryResponseSchema>;
type Comparison = z.infer<
  typeof knowledgeComparisonResponseSchema
>['comparison'];
type SelectionReceipt = z.infer<typeof knowledgeSelectionReceiptSchema>;
type Command = ReturnType<typeof useBusinessCommand>;
type Target = { project: Project; session: string };
const base = (id: string) => `/projects/${id}/knowledge`;
const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });

function Icon({
  name,
}: {
  name: 'plus' | 'upload' | 'download' | 'book' | 'refresh';
}) {
  const paths = {
    plus: 'M12 5v14M5 12h14',
    upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
    download: 'M12 3v13M7 11l5 5 5-5M4 17v4h16v-4',
    book: 'M3 4h6a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H3V4Zm18 0h-6a3 3 0 0 0-3 3v14a4 4 0 0 1 4-3h5V4Z',
    refresh: 'M20 10a8 8 0 1 0-1 8M20 4v6h-6',
  };
  return (
    <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
function Button({
  kind = '',
  icon,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: string;
  icon?: 'plus' | 'upload' | 'download' | 'book' | 'refresh';
}) {
  return (
    <button
      {...props}
      type={props.type ?? 'button'}
      className={`btn ${kind} ${props.className ?? ''}`}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}
function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      className={`notice mt ${error ? 'red' : ''}`}
      role={error ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}

function Dialog({
  open,
  title,
  children,
  footer,
  wide = false,
  confirmation = false,
  busy = false,
  zIndex = uiLayers.dialog,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  confirmation?: boolean;
  busy?: boolean;
  zIndex?: number;
  onClose: () => void;
}) {
  const Surface = confirmation ? Modal : EditorDrawer;
  return (
    <Surface
      open={open}
      title={title}
      width={confirmation ? 520 : wide ? 850 : 590}
      zIndex={zIndex}
      rootClassName="knowledge-page night-knowledge-editor"
      destroyOnHidden
      mask={{ closable: !busy }}
      closable={!busy}
      keyboard={!busy}
      onCancel={onClose}
      footer={footer ?? <Button onClick={onClose}>关闭</Button>}
    >
      {children}
    </Surface>
  );
}
function EditDialog({
  title,
  children,
  command,
  dirty,
  onClose,
  onSave,
  wide = false,
  saveLabel = '确认保存知识',
  allowSave = true,
  danger = false,
  submitting = command.pending,
  zIndex = uiLayers.dialog,
}: {
  title: string;
  children: ReactNode;
  command: Command;
  dirty: boolean;
  onClose: () => void;
  onSave: () => void;
  wide?: boolean;
  saveLabel?: string;
  allowSave?: boolean;
  danger?: boolean;
  submitting?: boolean;
  zIndex?: number;
}) {
  const [discard, setDiscard] = useState(false);
  function close() {
    if (command.pending) return;
    if (dirty) setDiscard(true);
    else onClose();
  }
  return (
    <>
      <Dialog
        open
        title={title}
        wide={wide}
        busy={command.pending}
        confirmation={danger}
        zIndex={zIndex}
        onClose={close}
        footer={
          <>
            <Button
              autoFocus={danger}
              disabled={command.pending}
              onClick={close}
            >
              取消
            </Button>
            <Button
              kind={danger ? 'danger' : 'primary'}
              disabled={command.pending || command.uncertain || !allowSave}
              onClick={onSave}
            >
              {submitting ? '正在提交…' : saveLabel}
            </Button>
          </>
        }
      >
        {command.error && !command.uncertain && (
          <Notice error>{command.error}</Notice>
        )}
        {children}
      </Dialog>
      <Dialog
        confirmation
        open={discard}
        title="有未保存修改"
        zIndex={Math.max(uiLayers.confirmation, zIndex + 100)}
        onClose={() => setDiscard(false)}
        footer={
          <>
            <Button onClick={() => setDiscard(false)}>继续编辑</Button>
            <Button kind="danger" onClick={onClose}>
              放弃本地修改
            </Button>
            <Button
              kind="primary"
              disabled={command.uncertain}
              onClick={() => {
                setDiscard(false);
                onSave();
              }}
            >
              保存
            </Button>
          </>
        }
      >
        {command.uncertain && <p>关闭编辑后，仍可查询原提交。</p>}
      </Dialog>
    </>
  );
}
function Recovery<T>({
  projectId,
  operation,
  command,
  schema,
  onRecovered,
}: {
  projectId: string;
  operation: string;
  command: Command;
  schema: z.ZodType<T>;
  onRecovered: (value: T) => void;
}) {
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState('');
  if (!command.uncertain) return null;
  return (
    <RecoveryBlock
      variant="pending"
      title="核对知识操作回执"
      reference={command.commandId}
      description={status || command.error}
      actions={
        <Button
          disabled={checking}
          onClick={() => {
            setChecking(true);
            void api(
              `${base(projectId)}/operation-status?operation=${encodeURIComponent(operation)}&key=${encodeURIComponent(command.commandId)}`,
              {},
              knowledgeOperationStatusSchema,
            )
              .then((result) => {
                if (result.command.status === 'completed') {
                  const checked = schema.safeParse(result.command.response);
                  if (!checked.success)
                    throw new Error(
                      '原操作已完成，但当前页面无法解析旧回执；请刷新资料，不能视为未发生。',
                    );
                  command.confirmRecoveredReceipt();
                  onRecovered(checked.data);
                } else setStatus(`原操作状态：${result.command.status}`);
              })
              .catch((error) =>
                setStatus(
                  error instanceof ApiError && error.status === 404
                    ? '暂未查到原回执，可稍后再查。'
                    : describeError(error),
                ),
              )
              .finally(() => setChecking(false));
          }}
        >
          查询原回执
        </Button>
      }
    />
  );
}
function DraftFields({
  value,
  onChange,
  between,
}: {
  value: KnowledgeDraft;
  onChange: (value: KnowledgeDraft) => void;
  between?: ReactNode;
}) {
  function set(key: keyof KnowledgeDraft, text: string) {
    onChange({ ...value, [key]: text });
  }
  return (
    <>
      <div className="night-knowledge-fields">
        <label className="field-label">
          标题
          <input
            className="field"
            value={value.title}
            maxLength={200}
            onChange={(event) => set('title', event.target.value)}
          />
        </label>
        <label className="field-label">
          正文格式
          <select
            value={value.bodyFormat}
            onChange={(event) =>
              onChange({
                ...value,
                bodyFormat: event.target.value === 'text' ? 'text' : 'markdown',
              })
            }
          >
            <option value="markdown">Markdown</option>
            <option value="text">纯文本</option>
          </select>
        </label>
      </div>
      {between}
      <label className="field-label mt night-knowledge-body-field">
        正文
        <textarea
          className="field"
          value={value.body}
          rows={9}
          maxLength={100000}
          onChange={(event) => set('body', event.target.value)}
        />
      </label>
      <details className="mt">
        <summary className="caption">索引摘要、标签与非秘密引用</summary>
        <div className="formgrid mt">
          <label className="field-label full">
            索引摘要
            <textarea
              className="field"
              value={value.summary}
              rows={2}
              maxLength={2000}
              placeholder="未填写时使用正文前100字作为轻索引摘要"
              onChange={(event) => set('summary', event.target.value)}
            />
          </label>
          <label className="field-label full">
            标签（每行一个）
            <textarea
              className="field"
              value={value.tags}
              rows={2}
              onChange={(event) => set('tags', event.target.value)}
            />
          </label>
          <label className="field-label">
            结构化配置引用 JSON
            <textarea
              className="field code-input"
              value={value.configurationRefs}
              rows={4}
              onChange={(event) => set('configurationRefs', event.target.value)}
            />
          </label>
          <label className="field-label">
            来源引用 JSON
            <textarea
              className="field code-input"
              value={value.sourceRefs}
              rows={4}
              onChange={(event) => set('sourceRefs', event.target.value)}
            />
          </label>
        </div>
        <p className="caption mt">
          配置填写本项目的 configurationId 与 description。来源类型为
          requirementVersion、file、url 或 knowledgeEntry。
        </p>
      </details>
    </>
  );
}

function SpaceEditor({
  target,
  existing,
  initialParentId,
  onSaved,
  onClose,
  nested = false,
}: {
  target: Target;
  existing?: SpaceFields;
  initialParentId?: string;
  onSaved: (space: KSpace) => void;
  onClose: () => void;
  nested?: boolean;
}) {
  const command = useBusinessCommand(target.session);
  const [name, setName] = useState(existing?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const operation = existing
    ? 'knowledge.spaces.revise'
    : 'knowledge.spaces.create';
  async function save() {
    const result = await command.run((commandId) =>
      api(
        `${base(target.project.id)}/spaces${existing ? `/${existing.id}` : ''}`,
        {
          method: existing ? 'PUT' : 'POST',
          body: {
            commandId,
            name,
            description,
            ...(existing
              ? { rowVersion: existing.rowVersion }
              : { parentId: initialParentId ?? null }),
          },
        },
        knowledgeSpaceResponseSchema,
      ),
    );
    if (result) onSaved(result.space);
  }
  return (
    <EditDialog
      title={existing ? '编辑子知识库' : '新增子知识库'}
      command={command}
      dirty={
        name !== (existing?.name ?? '') ||
        description !== (existing?.description ?? '')
      }
      onClose={onClose}
      onSave={() => void save()}
      saveLabel="保存子知识库"
      allowSave={Boolean(name.trim())}
      zIndex={nested ? uiLayers.nestedDialog : uiLayers.dialog}
    >
      <p className="caption mb">写入项目：{target.project.name}</p>
      {!existing && initialParentId && (
        <p className="caption mb">新建在当前所选目录下。</p>
      )}
      <fieldset
        disabled={command.pending || command.uncertain}
        style={{ border: 0, padding: 0, margin: 0 }}
      >
        <label className="field-label">
          子知识库名称
          <input
            className="field"
            value={name}
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field-label mt">
          说明
          <textarea
            className="field"
            value={description}
            rows={3}
            maxLength={2000}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
      </fieldset>
      <Recovery
        projectId={target.project.id}
        operation={operation}
        command={command}
        schema={knowledgeSpaceResponseSchema}
        onRecovered={(result) => onSaved(result.space)}
      />
    </EditDialog>
  );
}

function EntryEditor({
  target,
  existing,
  initialSpaceId,
  onSaved,
  onCompare,
  onClose,
}: {
  target: Target;
  existing?: EntryReply;
  initialSpaceId: string;
  onSaved: () => void;
  onCompare: (target: Target, spaceId: string, manifest: string) => void;
  onClose: () => void;
}) {
  const command = useBusinessCommand(target.session);
  const initial = existing
    ? draftFromKnowledge(existing.revision.content)
    : emptyKnowledgeDraft();
  const [draft, setDraft] = useState(initial);
  const [spaces, setSpaces] = useState<KSpace[]>([]);
  const [spaceId, setSpaceId] = useState(
    existing?.entry.spaceId ?? initialSpaceId,
  );
  const [stale, setStale] = useState(false);
  const [spaceEditor, setSpaceEditor] = useState<Target>();
  const [loadError, setLoadError] = useState('');
  const baselineSpace = useRef(existing?.entry.spaceId ?? initialSpaceId);
  useEffect(() => {
    const abort = new AbortController();
    void api(
      `${base(target.project.id)}/spaces`,
      { signal: abort.signal },
      knowledgeSpacesResponseSchema,
    )
      .then((result) => {
        setSpaces(result.spaces);
        if (!spaceId && result.spaces[0]) {
          baselineSpace.current = result.spaces[0].id;
          setSpaceId(result.spaces[0].id);
        }
      })
      .catch((error) => {
        if (!abort.signal.aborted) setLoadError(describeError(error));
      });
    return () => abort.abort();
  }, [target.project.id]);
  const operation = existing ? 'knowledge.revise' : 'knowledge.create';
  async function save() {
    const saved = await command.run(async (commandId) => {
      const content = parseKnowledgeDraft(draft);
      if (!spaceId) throw new Error('请选择本次知识所属子库。');
      try {
        return await api(
          `${base(target.project.id)}/entries${existing ? `/${existing.entry.id}` : ''}`,
          {
            method: existing ? 'PUT' : 'POST',
            body: existing
              ? {
                  commandId,
                  ...(spaceId !== existing.entry.spaceId ? { spaceId } : {}),
                  rowVersion: existing.entry.rowVersion,
                  baseRevisionId: existing.entry.revisionId,
                  content,
                }
              : { commandId, spaceId, content },
          },
          knowledgeEntryResponseSchema,
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 412) setStale(true);
        throw error;
      }
    });
    if (saved) onSaved();
  }
  return (
    <>
      <EditDialog
        title={existing ? '编辑项目知识' : '新增项目知识'}
        command={command}
        dirty={
          JSON.stringify(draft) !== JSON.stringify(initial) ||
          spaceId !== baselineSpace.current
        }
        onClose={onClose}
        onSave={() => void save()}
        wide
        allowSave={
          Boolean(draft.title.trim()) && Boolean(spaceId) && !loadError
        }
      >
        <p className="caption mb">
          写入项目：{target.project.name}
          {existing ? ` · 当前内容 r${existing.entry.revisionNo}` : ''}
        </p>
        {loadError && <Notice error>{loadError}</Notice>}
        <fieldset
          disabled={command.pending || command.uncertain}
          style={{ border: 0, padding: 0, margin: 0 }}
        >
          <DraftFields
            value={draft}
            onChange={setDraft}
            between={
              <label className="field-label mt">
                子知识库
                <div className="row">
                  <select
                    className="grow"
                    value={spaceId}
                    onChange={(event) => setSpaceId(event.target.value)}
                  >
                    <option value="">请选择子知识库</option>
                    {spaces.map((space) => (
                      <option key={space.id} value={space.id}>
                        {space.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    kind="small"
                    onClick={() =>
                      setSpaceEditor({
                        ...target,
                        session: crypto.randomUUID(),
                      })
                    }
                  >
                    新增子库
                  </Button>
                </div>
              </label>
            }
          />
        </fieldset>
        <p className="caption mt">请勿填写密码或令牌。</p>
        {stale && existing && (
          <Notice>
            平台内容已更新，本地正文仍保留。
            <div className="row mt">
              <Button
                onClick={() => {
                  try {
                    onCompare(
                      target,
                      spaceId,
                      JSON.stringify(
                        [
                          {
                            operation: 'upsert',
                            localId: existing.entry.id,
                            entryId: existing.entry.id,
                            baseRevisionId: existing.entry.revisionId,
                            content: parseKnowledgeDraft(draft),
                          },
                        ],
                        null,
                        2,
                      ),
                    );
                  } catch (error) {
                    command.setError(describeError(error));
                  }
                }}
              >
                保留本地草稿并进入比较
              </Button>
            </div>
          </Notice>
        )}
        <Recovery
          projectId={target.project.id}
          operation={operation}
          command={command}
          schema={knowledgeEntryResponseSchema}
          onRecovered={onSaved}
        />
      </EditDialog>
      {spaceEditor && (
        <SpaceEditor
          target={spaceEditor}
          nested
          onClose={() => setSpaceEditor(undefined)}
          onSaved={(space) => {
            setSpaces((rows) => [...rows, space]);
            setSpaceId(space.id);
            setSpaceEditor(undefined);
          }}
        />
      )}
    </>
  );
}

function HistoryDialog({
  target,
  entryId,
  onChanged,
  onClose,
  restoreMode = false,
}: {
  target: Target;
  entryId: string;
  onChanged: () => void;
  onClose: () => void;
  restoreMode?: boolean;
}) {
  const [restoredRevision, setRestoredRevision] = useState<number>();
  const [history, setHistory] = useState<History>();
  const [selected, setSelected] = useState<EntryReply>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [restore, setRestore] = useState<{
    session: string;
    preview: z.infer<typeof knowledgeRestorePreviewSchema>;
  }>();
  function reload() {
    setLoading(true);
    setError('');
    setSelected(undefined);
    void api(
      `${base(target.project.id)}/entries/${entryId}/history`,
      {},
      knowledgeHistoryResponseSchema,
    )
      .then(setHistory)
      .catch((failure) => setError(describeError(failure)))
      .finally(() => setLoading(false));
  }
  useEffect(reload, [target.session, entryId]);
  function read(id: string) {
    setLoading(true);
    setSelected(undefined);
    setError('');
    void api(
      `${base(target.project.id)}/entries/${entryId}/revisions/${id}`,
      {},
      knowledgeEntryResponseSchema,
    )
      .then(setSelected)
      .catch((failure) => setError(describeError(failure)))
      .finally(() => setLoading(false));
  }
  function prepareRestore(revisionId: string) {
    setLoading(true);
    setError('');
    void api(
      `${base(target.project.id)}/entries/${entryId}/restore-preview?revisionId=${revisionId}`,
      {},
      knowledgeRestorePreviewSchema,
    )
      .then((preview) => setRestore({ session: crypto.randomUUID(), preview }))
      .catch((failure) => setError(describeError(failure)))
      .finally(() => setLoading(false));
  }
  return (
    <>
      <Dialog
        open
        title={restoreMode ? '恢复知识条目：选择历史版本' : '知识版本历史'}
        wide
        onClose={onClose}
        zIndex={uiLayers.detail}
      >
        <p className="caption mb">
          {target.project.name}
          {restoredRevision !== undefined && ` · 已恢复为 r${restoredRevision}`}
        </p>
        {error && <Notice error>{error}</Notice>}
        {loading && <p className="caption">正在读取…</p>}
        <div className="two">
          <div className="card">
            {history?.revisions.map((revision) => (
              <div key={revision.id} className="run-row">
                <div className="between">
                  <strong>
                    r{revision.revisionNo} · {revision.title}
                  </strong>
                  <span className={`badge ${revision.deleted ? 'red' : ''}`}>
                    {revision.deleted ? '删除标记' : '正文修订'}
                  </span>
                </div>
                <p className="caption">{date(revision.createdAt)}</p>
                <div className="row mt">
                  <Button kind="small" onClick={() => read(revision.id)}>
                    查看正文
                  </Button>
                  {history.entry.revisionId === revision.id &&
                  !revision.deleted ? (
                    <span className="badge">当前</span>
                  ) : (
                    <Button
                      kind="small"
                      disabled={revision.deleted || loading}
                      onClick={() => prepareRestore(revision.id)}
                    >
                      恢复此版本
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <section className="card pad">
            {selected ? (
              <>
                <div className="between">
                  <h3>{selected.revision.content.title}</h3>
                  <span className="caption">
                    r{selected.revision.revisionNo}
                  </span>
                </div>
                <pre className="code mt">
                  {selected.revision.content.body || '此修订没有正文。'}
                </pre>
                <p className="caption mt">
                  {selected.entry.deleted
                    ? '条目已删除'
                    : `所选修订 r${selected.revision.revisionNo}`}
                </p>
              </>
            ) : (
              <div className="empty">
                <h2>选择一个修订</h2>
              </div>
            )}
          </section>
        </div>
      </Dialog>
      {restore && (
        <RestoreDialog
          target={{ ...target, session: restore.session }}
          entryId={entryId}
          preview={restore.preview}
          onClose={() => setRestore(undefined)}
          onSaved={(result) => {
            setRestoredRevision(result.entry.revisionNo);
            setRestore(undefined);
            reload();
            setSelected(undefined);
            onChanged();
          }}
        />
      )}
    </>
  );
}
function RestoreDialog({
  target,
  entryId,
  preview,
  onSaved,
  onClose,
}: {
  target: Target;
  entryId: string;
  preview: z.infer<typeof knowledgeRestorePreviewSchema>;
  onSaved: (result: EntryReply) => void;
  onClose: () => void;
}) {
  const command = useBusinessCommand(target.session);
  async function save() {
    const result = await command.run((commandId) =>
      api(
        `${base(target.project.id)}/entries/${entryId}/restore`,
        {
          method: 'POST',
          body: {
            commandId,
            baseRevisionId: preview.current.revisionId,
            rowVersion: preview.current.rowVersion,
            sourceRevisionId: preview.source.id,
          },
        },
        knowledgeEntryResponseSchema,
      ),
    );
    if (result) onSaved(result);
  }
  return (
    <EditDialog
      title="确认恢复知识版本"
      command={command}
      dirty={false}
      onClose={onClose}
      onSave={() => void save()}
      saveLabel="确认恢复为新修订"
      zIndex={uiLayers.confirmation}
      wide
    >
      <p>
        {target.project.name} · 将 r{preview.source.revisionNo}{' '}
        的内容恢复为新当前修订，当前 r{preview.current.revisionNo}{' '}
        及其后续历史继续保留。
      </p>
      <h3 className="mt">{preview.source.content.title}</h3>
      <pre className="code mt">{preview.source.content.body}</pre>
      <Recovery
        projectId={target.project.id}
        operation="knowledge.restore"
        command={command}
        schema={knowledgeEntryResponseSchema}
        onRecovered={onSaved}
      />
    </EditDialog>
  );
}

function RemoveDialog({
  target,
  entry,
  onSaved,
  onClose,
}: {
  target: Target;
  entry: KnowledgeIndexItem;
  onSaved: () => void;
  onClose: () => void;
}) {
  const command = useBusinessCommand(target.session);
  async function save() {
    const result = await command.run((commandId) =>
      api(
        `${base(target.project.id)}/entries/${entry.id}`,
        {
          method: 'DELETE',
          body: {
            commandId,
            rowVersion: entry.rowVersion,
            baseRevisionId: entry.revisionId,
          },
        },
        deleteKnowledgeEntryReceiptSchema,
      ),
    );
    if (result) onSaved();
  }
  return (
    <EditDialog
      title={`删除「${entry.title}」？`}
      command={command}
      dirty={false}
      onClose={onClose}
      onSave={() => void save()}
      saveLabel="删除"
      danger
      zIndex={uiLayers.confirmation}
    >
      <p>删除后，后续对话将无法引用这条知识。可从历史版本恢复。</p>
      <Recovery
        projectId={target.project.id}
        operation="knowledge.explicit-delete"
        command={command}
        schema={deleteKnowledgeEntryReceiptSchema}
        onRecovered={onSaved}
      />
    </EditDialog>
  );
}

function MoveKnowledgeDialog({
  target,
  node,
  nodes,
  onSaved,
  onClose,
}: {
  target: Target;
  node: KNode;
  nodes: KNode[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const command = useBusinessCommand(target.session);
  const [parentId, setParentId] = useState(node.parentId ?? '');
  const spaces = nodes.filter(
    (candidate): candidate is Extract<KNode, { kind: 'space' }> =>
      candidate.kind === 'space' &&
      !candidate.deleted &&
      !candidate.archived &&
      (node.kind !== 'space' ||
        (candidate.id !== node.id &&
          !candidate.path.some((item) => item.id === node.id))),
  );
  const baseline = node.parentId ?? '';
  const operation =
    node.kind === 'space' ? 'knowledge.spaces.move' : 'knowledge.move';
  async function save() {
    const result = await command.run(async (commandId) => {
      if (node.kind === 'space')
        return api(
          `${base(target.project.id)}/spaces/${node.id}/move`,
          {
            method: 'POST',
            body: {
              commandId,
              rowVersion: node.rowVersion,
              parentId: parentId || null,
              position: node.position,
            },
          },
          knowledgeSpaceResponseSchema,
        );
      return api(
        `${base(target.project.id)}/entries/${node.id}/move`,
        {
          method: 'POST',
          body: {
            commandId,
            rowVersion: node.rowVersion,
            spaceId: parentId,
          },
        },
        knowledgeEntryResponseSchema,
      );
    });
    if (result) onSaved();
  }
  return (
    <EditDialog
      title={`移动“${node.title}”`}
      command={command}
      dirty={parentId !== baseline}
      onClose={onClose}
      onSave={() => void save()}
      saveLabel="移动"
      allowSave={node.kind === 'space' || Boolean(parentId)}
    >
      <p>移动只改变目录位置，条目编号、正文修订、来源和历史引用保持不变。</p>
      <label className="field-label mt">
        {node.kind === 'space' ? '目标父目录' : '目标子知识库'}
        <select
          value={parentId}
          disabled={command.pending || command.uncertain}
          onChange={(event) => setParentId(event.target.value)}
        >
          <option value="">项目知识根目录</option>
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>
              {space.path.map((item) => item.title).join(' / ')}
            </option>
          ))}
        </select>
      </label>
      {node.kind === 'space' ? (
        <Recovery
          projectId={target.project.id}
          operation={operation}
          command={command}
          schema={knowledgeSpaceResponseSchema}
          onRecovered={onSaved}
        />
      ) : (
        <Recovery
          projectId={target.project.id}
          operation={operation}
          command={command}
          schema={knowledgeEntryResponseSchema}
          onRecovered={onSaved}
        />
      )}
    </EditDialog>
  );
}

function ArchiveKnowledgeDialog({
  target,
  node,
  action,
  onSaved,
  onClose,
}: {
  target: Target;
  node: KNode;
  action: 'archive' | 'restore';
  onSaved: () => void;
  onClose: () => void;
}) {
  const command = useBusinessCommand(target.session);
  const operation =
    node.kind === 'space'
      ? action === 'archive'
        ? 'knowledge.spaces.archive'
        : 'knowledge.spaces.restore'
      : action === 'archive'
        ? 'knowledge.archive'
        : 'knowledge.restore-entry';
  async function save() {
    const result = await command.run(async (commandId) => {
      if (node.kind === 'space')
        return api(
          `${base(target.project.id)}/spaces/${node.id}/${action}`,
          {
            method: 'POST',
            body: { commandId, rowVersion: node.rowVersion },
          },
          knowledgeSpaceResponseSchema,
        );
      return api(
        `${base(target.project.id)}/entries/${node.id}/${action === 'archive' ? 'archive' : 'restore-entry'}`,
        {
          method: 'POST',
          body: { commandId, rowVersion: node.rowVersion },
        },
        knowledgeEntryResponseSchema,
      );
    });
    if (result) onSaved();
  }
  return (
    <EditDialog
      title={`${action === 'archive' ? '归档' : '恢复'}“${node.title}”`}
      command={command}
      dirty={false}
      onClose={onClose}
      onSave={() => void save()}
      saveLabel={action === 'archive' ? '归档' : '恢复'}
      danger={action === 'archive'}
      zIndex={uiLayers.confirmation}
    >
      <p>
        {action === 'archive'
          ? node.kind === 'space'
            ? '归档后整个子树退出普通目录、搜索和 AI 默认检索，历史引用继续保留。'
            : '归档后此条目退出普通目录、搜索和 AI 默认检索，历史版本继续保留。'
          : '恢复只恢复当前目录入口，不会恢复曾经单独删除的内容。'}
      </p>
      {node.kind === 'space' ? (
        <Recovery
          projectId={target.project.id}
          operation={operation}
          command={command}
          schema={knowledgeSpaceResponseSchema}
          onRecovered={onSaved}
        />
      ) : (
        <Recovery
          projectId={target.project.id}
          operation={operation}
          command={command}
          schema={knowledgeEntryResponseSchema}
          onRecovered={onSaved}
        />
      )}
    </EditDialog>
  );
}

function DeleteSpaceDialog({
  target,
  node,
  onSaved,
  onClose,
}: {
  target: Target;
  node: Extract<KNode, { kind: 'space' }>;
  onSaved: () => void;
  onClose: () => void;
}) {
  const command = useBusinessCommand(target.session);
  const [impact, setImpact] =
    useState<z.infer<typeof knowledgeSpaceImpactSchema>>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    void api(
      `${base(target.project.id)}/spaces/${node.id}/impact`,
      { signal: abort.signal },
      knowledgeSpaceImpactSchema,
    )
      .then((result) => {
        if (!abort.signal.aborted) setImpact(result);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [node.id, target.project.id]);
  async function save() {
    if (!impact?.canDelete) return;
    const result = await command.run((commandId) =>
      api(
        `${base(target.project.id)}/spaces/${node.id}/delete`,
        {
          method: 'POST',
          body: {
            commandId,
            rowVersion: node.rowVersion,
            scopeDigest: impact.scopeDigest,
          },
        },
        z.object({
          space: knowledgeSpaceResponseSchema.shape.space,
          historyRetained: z.literal(true),
        }),
      ),
    );
    if (result) onSaved();
  }
  return (
    <EditDialog
      title={`删除空子库“${node.title}”`}
      command={command}
      dirty={false}
      onClose={onClose}
      onSave={() => void save()}
      saveLabel="删除空子库"
      danger
      allowSave={Boolean(impact?.canDelete) && !loading}
      zIndex={uiLayers.confirmation}
    >
      {loading && <p>正在核对子库内容…</p>}
      {error && <Notice error>{error}</Notice>}
      {impact && (
        <>
          <p>
            子目录 {impact.childSpaceCount}，知识条目 {impact.entryCount}
            （含删除历史 {impact.deletedEntryCount}），比较{' '}
            {impact.comparisonCount}
            ，选择回执 {impact.selectionCount}。
          </p>
          {!impact.canDelete && (
            <Notice error>{impact.blockers.join('；')}</Notice>
          )}
        </>
      )}
      <Recovery
        projectId={target.project.id}
        operation="knowledge.spaces.delete-empty"
        command={command}
        schema={z.object({
          space: knowledgeSpaceResponseSchema.shape.space,
          historyRetained: z.literal(true),
        })}
        onRecovered={onSaved}
      />
    </EditDialog>
  );
}

const classify = {
  create: '新增',
  update: '修改',
  explicitDelete: '明确删除',
  conflict: '冲突待选择',
  unchanged: '未变化',
};
function CompareDialog({
  target,
  initialSpaceId,
  initialText = '[]',
  initialComparison,
  onChanged,
  onClose,
}: {
  target: Target;
  initialSpaceId: string;
  initialText?: string;
  initialComparison?: Comparison;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [spaces, setSpaces] = useState<KSpace[]>([]);
  const [spaceId, setSpaceId] = useState(initialSpaceId);
  const [text, setText] = useState(initialText);
  const editor = editableReferences(text);
  const [asNew, setAsNew] = useState(false);
  const [comparison, setComparison] = useState<Comparison | undefined>(
    initialComparison,
  );
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [round, setRound] = useState(0);
  const [choices, setChoices] = useState<
    Record<string, 'local' | 'remote' | 'merged'>
  >({});
  const [merged, setMerged] = useState<Record<string, KnowledgeDraft>>({});
  const [receipt, setReceipt] = useState<SelectionReceipt>();
  const [error, setError] = useState('');
  const [selectionHistory, setSelectionHistory] =
    useState<z.infer<typeof knowledgeSelectionHistorySchema>>();
  const [checkingHistory, setCheckingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');
  useEffect(() => {
    if (!comparison) return;
    const abort = new AbortController();
    setSelectionHistory(undefined);
    setCheckingHistory(true);
    setHistoryError('');
    void api(
      `${base(target.project.id)}/comparisons/${comparison.id}/selections`,
      { signal: abort.signal },
      knowledgeSelectionHistorySchema,
    )
      .then((result) => {
        if (!abort.signal.aborted) setSelectionHistory(result);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setHistoryError(describeError(failure));
      })
      .finally(() => {
        if (!abort.signal.aborted) setCheckingHistory(false);
      });
    return () => abort.abort();
  }, [target.project.id, comparison?.id]);
  const compareCommand = useBusinessCommand(
    `${target.session}:compare:${round}`,
  );
  const commitCommand = useBusinessCommand(
    comparison ? `${target.session}:commit:${comparison.id}` : null,
  );
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    void api(
      `${base(target.project.id)}/spaces`,
      { signal: abort.signal },
      knowledgeSpacesResponseSchema,
    )
      .then((result) => {
        if (abort.signal.aborted) return;
        setSpaces(result.spaces);
        if (!spaceId && result.spaces[0]) setSpaceId(result.spaces[0].id);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      });
    return () => abort.abort();
  }, [target.project.id]);
  const locked =
    checkingHistory ||
    Boolean(historyError) ||
    compareCommand.pending ||
    compareCommand.uncertain ||
    commitCommand.pending ||
    commitCommand.uncertain;
  function invalidate(next: string) {
    setText(next);
    setComparison(undefined);
    setReceipt(undefined);
    setShowUnchanged(false);
    setChoices({});
    setSelectionHistory(undefined);
    setRound((value) => value + 1);
  }
  async function compare() {
    setError('');
    const result = await compareCommand.run((commandId) => {
      if (!spaceId) throw new Error('请明确选择本次比较子库。');
      return api(
        `${base(target.project.id)}/comparisons`,
        {
          method: 'POST',
          body: {
            commandId,
            spaceId,
            localManifest: parseKnowledgeManifest(
              text,
              target.project.id,
              asNew,
            ),
          },
        },
        knowledgeComparisonResponseSchema,
      );
    });
    if (result) {
      setComparison(result.comparison);
      setReceipt(undefined);
      setChoices({});
    }
  }
  const mergeKey = (item: KnowledgeComparisonItem) =>
    item.localId ?? item.entryId ?? item.changeId;
  function selected(): z.infer<typeof knowledgeChoiceSchema>[] {
    if (!comparison) return [];
    return comparison.items.flatMap<z.infer<typeof knowledgeChoiceSchema>>(
      (item) => {
        const choice = choices[item.changeId];
        if (!choice) return [];
        if (choice === 'merged')
          return [
            {
              changeId: item.changeId,
              choice,
              content: parseKnowledgeDraft(
                merged[mergeKey(item)] ??
                  draftFromKnowledge(item.localContent!),
              ),
            },
          ];
        return [{ changeId: item.changeId, choice }];
      },
    );
  }
  async function commit() {
    if (!comparison) return;
    if (
      selectionHistory?.comparisonId !== comparison.id ||
      checkingHistory ||
      historyError ||
      selectionHistory.selections.length
    )
      return;
    const result = await commitCommand.run((commandId) => {
      const selections = selected();
      if (!selections.length)
        throw new Error('请逐项明确选择需要提交的本地、平台或合并内容。');
      return api(
        `${base(target.project.id)}/comparisons/${comparison.id}/commit`,
        {
          method: 'POST',
          body: {
            commandId,
            comparisonId: comparison.id,
            scopeDigest: comparison.scopeDigest,
            selections,
          },
        },
        knowledgeSelectionReceiptSchema,
      );
    });
    if (result) {
      acceptReceipt(result);
    }
  }
  function acceptReceipt(result: SelectionReceipt) {
    setReceipt(result);
    if (comparison && !initialComparison) {
      try {
        const manifest = parseKnowledgeManifest(text, target.project.id, asNew);
        setText(
          JSON.stringify(
            applyKnowledgeSelectionReceipt(manifest, comparison, result),
            null,
            2,
          ),
        );
        setAsNew(false);
      } catch (failure) {
        setError(describeError(failure));
      }
    }
    onChanged();
  }
  function mapCandidate(item: KnowledgeComparisonItem, id: string) {
    try {
      const manifest = parseKnowledgeManifest(text, target.project.id, asNew);
      const next = manifest.map((local) =>
        local.localId === item.localId && local.operation === 'upsert'
          ? { ...local, entryId: id, baseRevisionId: null }
          : local,
      );
      setAsNew(false);
      invalidate(JSON.stringify(next, null, 2));
    } catch (failure) {
      setError(describeError(failure));
    }
  }
  const activeCommand = comparison ? commitCommand : compareCommand;
  const hasPriorSelection = Boolean(selectionHistory?.selections.length);
  async function moreHistory() {
    if (!comparison || !selectionHistory?.nextCursor || checkingHistory) return;
    const prior = selectionHistory;
    setCheckingHistory(true);
    try {
      const result = await api(
        `${base(target.project.id)}/comparisons/${comparison.id}/selections?afterSelectionId=${prior.nextCursor}`,
        {},
        knowledgeSelectionHistorySchema,
      );
      setSelectionHistory({
        ...result,
        selections: [...prior.selections, ...result.selections],
      });
    } catch (failure) {
      setHistoryError(describeError(failure));
    } finally {
      setCheckingHistory(false);
    }
  }
  const unchangedCount =
    comparison?.items.filter((item) => item.classification === 'unchanged')
      .length ?? 0;
  const receiptConflicts =
    receipt?.results.filter((item) => item.status === 'conflict') ?? [];
  const receiptSuccesses =
    receipt?.results.filter((item) => item.status !== 'conflict') ?? [];
  return (
    <EditDialog
      title="导入并比较项目知识"
      command={activeCommand}
      submitting={checkingHistory || commitCommand.pending}
      dirty={
        receipt
          ? receipt.results.some((item) => item.status === 'conflict')
          : text !== initialText || Boolean(Object.keys(choices).length)
      }
      onClose={onClose}
      onSave={() => void commit()}
      saveLabel={`确认提交所选 ${Object.keys(choices).length} 项`}
      wide
      allowSave={
        Boolean(comparison) &&
        selectionHistory?.comparisonId === comparison?.id &&
        !hasPriorSelection &&
        Boolean(Object.keys(choices).length) &&
        !receipt &&
        !locked
      }
    >
      <p className="caption mb">
        写入项目：{target.project.name}
        。仅处理本次明确选择的子库/条目；未选项和清单缺席不代表删除。
      </p>
      {error && <Notice error>{error}</Notice>}
      {historyError && (
        <Notice error>
          {historyError} 当前未确认已有回执，未开放再次提交。
        </Notice>
      )}
      {compareCommand.error && comparison && (
        <Notice error>{compareCommand.error}</Notice>
      )}
      {!initialComparison && (
        <fieldset
          disabled={locked}
          style={{ border: 0, padding: 0, margin: 0 }}
        >
          <div className="formgrid">
            <label className="field-label">
              本次比较子库
              <select
                value={spaceId}
                onChange={(event) => {
                  setSpaceId(event.target.value);
                  invalidate(text);
                }}
              >
                {spaces.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="field-label">
              本地知识包
              <div className="row wrap">
                <Button icon="upload" onClick={() => file.current?.click()}>
                  选择知识 JSON
                </Button>
                <Button
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(editor.display)
                      .catch(() =>
                        setError('未能复制，请直接从本地清单输入框复制。'),
                      );
                  }}
                >
                  复制保留的本地清单
                </Button>
              </div>
            </div>
          </div>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              const selectedFile = event.target.files?.[0];
              if (!selectedFile) return;
              if (selectedFile.size > 512 * 1024) {
                setError('单次输入最多512KiB，请明确拆分范围，不会静默截断。');
                return;
              }
              void selectedFile
                .text()
                .then(invalidate)
                .catch(() => setError('未能读取所选文件。'));
              event.target.value = '';
            }}
          />
          <label className="field-label mt">
            本地清单 / 导出包 JSON
            <textarea
              className="field code-input"
              value={editor.display}
              rows={7}
              onChange={(event) =>
                invalidate(editor.original(event.target.value))
              }
            />
          </label>
          <label className="row mt">
            <input
              type="checkbox"
              checked={asNew}
              onChange={(event) => {
                setAsNew(event.target.checked);
                invalidate(text);
              }}
            />
            明确作为新条目复制，不复用原项目条目身份（引用仍需核对）
          </label>
          <p className="caption mt">
            支持知识导出包，或含新增、更新、删除内容的清单，每次最多 100 项。
          </p>
          <div className="row mt">
            <Button
              kind="primary"
              disabled={
                !spaceId || compareCommand.pending || Boolean(comparison)
              }
              onClick={() => void compare()}
            >
              {compareCommand.pending ? '正在比较…' : '比较双方清单'}
            </Button>
            <Button
              disabled={!comparison}
              onClick={() => {
                setComparison(undefined);
                setReceipt(undefined);
                setChoices({});
                setRound((value) => value + 1);
              }}
            >
              保留输入并重置比较
            </Button>
          </div>
        </fieldset>
      )}
      {!comparison && (
        <Recovery
          projectId={target.project.id}
          operation="knowledge.compare"
          command={compareCommand}
          schema={knowledgeComparisonResponseSchema}
          onRecovered={(result) => setComparison(result.comparison)}
        />
      )}
      {comparison && (
        <div className="stack mt">
          {unchangedCount > 0 && (
            <Button
              kind="small"
              onClick={() => setShowUnchanged(!showUnchanged)}
            >
              {showUnchanged ? '收起' : '查看'}未变化条目（{unchangedCount}）
            </Button>
          )}
          {comparison.items
            .filter(
              (item) => item.classification !== 'unchanged' || showUnchanged,
            )
            .map((item) => (
              <section key={item.changeId} className="card pad">
                <div className="between">
                  <h3>
                    {item.localContent?.title ??
                      item.remoteIndex?.title ??
                      humanText(item.localId ?? '')}
                  </h3>
                  <span
                    className={`badge ${item.classification === 'conflict' ? 'amber' : item.classification === 'explicitDelete' ? 'red' : ''}`}
                  >
                    {classify[item.classification]}
                  </span>
                </div>
                <p className="caption mt">{item.reason}</p>
                {item.matchCandidates.length > 0 && (
                  <div className="notice mt">
                    发现可能同名的正式条目；不会自动当作同一身份。
                    <div className="row wrap mt">
                      {item.matchCandidates.map((candidate) => (
                        <Button
                          key={candidate.id}
                          kind="small"
                          disabled={
                            locked ||
                            Boolean(receipt) ||
                            hasPriorSelection ||
                            Boolean(initialComparison)
                          }
                          onClick={() => mapCandidate(item, candidate.id)}
                        >
                          明确映射 {candidate.title} ·{' '}
                          {businessNumber(candidate.id)}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                {item.localOperation !== null &&
                  item.classification !== 'unchanged' && (
                    <>
                      <div className="two mt">
                        <div>
                          <span className="caption">本地提出的内容</span>
                          <pre className="code">
                            {item.localContent?.body ??
                              '明确删除此条目的当前入口，保留历史。'}
                          </pre>
                        </div>
                        <div>
                          <span className="caption">
                            平台比较时内容
                            {item.remoteIndex
                              ? ` · r${item.remoteIndex.revisionNo}`
                              : ''}
                            {item.remoteDeleted ? ' · 已删除' : ''}
                          </span>
                          <pre className="code">
                            {item.remoteContent?.body ?? '平台没有已映射条目。'}
                          </pre>
                        </div>
                      </div>
                      <fieldset
                        disabled={
                          locked || Boolean(receipt) || hasPriorSelection
                        }
                        style={{ border: 0, padding: 0, margin: 0 }}
                      >
                        <div className="row wrap mt">
                          {(
                            [
                              'local',
                              'remote',
                              ...(item.localOperation === 'upsert'
                                ? ['merged']
                                : []),
                            ] as ('local' | 'remote' | 'merged')[]
                          ).map((choice) => (
                            <label className="row" key={choice}>
                              <input
                                type="radio"
                                name={`knowledge-choice-${item.changeId}`}
                                checked={choices[item.changeId] === choice}
                                onChange={() => {
                                  setChoices((values) => ({
                                    ...values,
                                    [item.changeId]: choice,
                                  }));
                                  if (choice === 'merged' && item.localContent)
                                    setMerged((values) => ({
                                      ...values,
                                      [mergeKey(item)]:
                                        values[mergeKey(item)] ??
                                        draftFromKnowledge(item.localContent!),
                                    }));
                                }}
                              />
                              {choice === 'local'
                                ? item.localOperation === 'explicitDelete'
                                  ? '明确删除'
                                  : '保留本地内容'
                                : choice === 'remote'
                                  ? '保留平台内容'
                                  : '人工编辑合并内容'}
                            </label>
                          ))}
                          <Button
                            kind="small"
                            onClick={() =>
                              setChoices((values) => {
                                const next = { ...values };
                                delete next[item.changeId];
                                return next;
                              })
                            }
                          >
                            本轮不提交
                          </Button>
                        </div>
                        {choices[item.changeId] === 'merged' && (
                          <div className="mt">
                            <DraftFields
                              value={
                                merged[mergeKey(item)] ??
                                draftFromKnowledge(item.localContent!)
                              }
                              onChange={(draft) =>
                                setMerged((values) => ({
                                  ...values,
                                  [mergeKey(item)]: draft,
                                }))
                              }
                            />
                          </div>
                        )}
                      </fieldset>
                    </>
                  )}
              </section>
            ))}
        </div>
      )}
      {hasPriorSelection && (
        <Notice>
          此比较已有人工选择回执，保持原记录，不重复提交。剩余变更可在原本地工作稿中重新比较。
          {selectionHistory?.selections.map(
            ({ receipt: previous, createdAt }) => (
              <details key={previous.selectionId} className="mt">
                <summary>
                  {date(createdAt)} · {businessNumber(previous.selectionId)} ·
                  已处理 {previous.results.length} 项
                </summary>
                {previous.results.map((item) => (
                  <p key={item.changeId}>
                    {comparison?.items.find(
                      (candidate) => candidate.changeId === item.changeId,
                    )?.localContent?.title ??
                      comparison?.items.find(
                        (candidate) => candidate.changeId === item.changeId,
                      )?.remoteIndex?.title ??
                      '知识条目'}
                    ：
                    {
                      (
                        {
                          created: '已新增',
                          updated: '已更新',
                          deleted: '已删除',
                          keptRemote: '保留平台',
                          unchanged: '内容未变',
                          conflict: '冲突，未覆盖',
                        } as const
                      )[item.status]
                    }
                    {item.code ? `（${item.code}）` : ''}
                    <span className="caption">
                      {' '}
                      · 条目 {businessNumber(item.entryId, '—')} · 修订{' '}
                      {businessNumber(item.revisionId, '—')}
                    </span>
                  </p>
                ))}
              </details>
            ),
          )}
          {selectionHistory?.hasMore && (
            <Button
              disabled={checkingHistory}
              onClick={() => void moreHistory()}
            >
              读取更多原回执
            </Button>
          )}
        </Notice>
      )}
      {receipt && (
        <Notice
          error={receipt.results.some((item) => item.status === 'conflict')}
        >
          已处理 {receipt.results.length} 项
          {receiptConflicts.length > 0 &&
            `，其中冲突 ${receiptConflicts.length} 项`}
          。
          {[receiptConflicts, receiptSuccesses].map((items, group) => {
            if (!items.length) return null;
            const rows = items.map((item) => {
              const compared = comparison?.items.find(
                (candidate) => candidate.changeId === item.changeId,
              );
              const title =
                compared?.remoteIndex?.title ??
                compared?.localContent?.title ??
                compared?.localId ??
                item.entryId ??
                item.changeId;
              return (
                <p key={item.changeId}>
                  <strong>{humanText(title)}</strong>：
                  {
                    (
                      {
                        created: '已新建',
                        updated: '已保存',
                        deleted: '已删除当前入口',
                        keptRemote: '保留平台，未写入',
                        unchanged: '内容未变',
                        conflict: '冲突，未覆盖',
                      } as const
                    )[item.status]
                  }
                  {item.code === 'STALE_BASE_REVISION'
                    ? '：比较后的平台内容已变化'
                    : item.code
                      ? `：需核对前置条件（${item.code}）`
                      : ''}
                  {item.status === 'conflict' && item.remoteCurrent && (
                    <>
                      {' '}
                      （比较基准 r{compared?.remoteIndex?.revisionNo ?? '—'}
                      {' → '}回执时平台 r{item.remoteCurrent.revisionNo}；
                      本地输入保留，平台当前内容未覆盖）
                    </>
                  )}
                </p>
              );
            });
            return group === 0 ? (
              <section key="conflicts">
                {rows}
                <p>冲突项保留本地输入，可重新比较。</p>
              </section>
            ) : (
              <details key="saved">
                <summary>查看已处理的 {items.length} 项</summary>
                {rows}
              </details>
            );
          })}
        </Notice>
      )}
      {comparison && (
        <Recovery
          projectId={target.project.id}
          operation="knowledge.commit-selection"
          command={commitCommand}
          schema={knowledgeSelectionReceiptSchema}
          onRecovered={acceptReceipt}
        />
      )}
    </EditDialog>
  );
}

function ExportDialog({
  project,
  entries,
  onClose,
}: {
  project: Project;
  entries: KNode[];
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setBusy(true);
    setError('');
    try {
      const selection = selected.map((id) => {
        const entry = entries.find((item) => item.id === id);
        if (!entry || entry.kind !== 'entry')
          throw new Error('所选索引已变化，请重新核对范围。');
        return { entryId: entry.id, revisionId: entry.revisionId };
      });
      const response = await fetch(
        `/api/v1${base(project.id)}/export?selection=${encodeURIComponent(JSON.stringify(selection))}`,
        {
          credentials: 'same-origin',
          redirect: 'error',
          signal: AbortSignal.timeout(180000),
        },
      );
      if (!response.ok) {
        if (response.status === 401)
          window.dispatchEvent(new Event('aitesthub:session-expired'));
        throw new Error(
          `导出未完成（HTTP ${response.status}），请检查当前项目权限/条目状态。`,
        );
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'AITestHub-知识包.json';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      onClose();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      title="导出知识包"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            kind="primary"
            disabled={busy || !selected.length}
            onClick={() => void download()}
          >
            {busy ? '正在生成…' : `导出所选 ${selected.length} 项`}
          </Button>
        </>
      }
    >
      <p className="caption">
        {project.name} · 导出所选条目的固定修订，每包最多 20 项。
      </p>
      {error && <Notice error>{error}</Notice>}
      <div className="stack mt">
        {entries
          .filter((entry) => entry.kind === 'entry' && !entry.deleted)
          .map((entry) => (
            <label key={entry.id} className="row">
              <input
                type="checkbox"
                checked={selected.includes(entry.id)}
                disabled={
                  busy ||
                  (selected.length >= 20 && !selected.includes(entry.id))
                }
                onChange={(event) =>
                  setSelected((items) =>
                    event.target.checked
                      ? [...items, entry.id]
                      : items.filter((id) => id !== entry.id),
                  )
                }
              />
              <span>{entry.title}</span>
              <span className="caption">r{entry.revisionNo}</span>
            </label>
          ))}
      </div>
    </Dialog>
  );
}

const knowledgeTreeLimit = 2000;
function explorerNodes(nodes: KNode[]): ExplorerNode[] {
  // Entries are limited across the entire tree. Don't show a partial count as a total.
  const complete =
    nodes.filter((node) => node.kind === 'entry').length < knowledgeTreeLimit;
  const children = new Map<string | null, KNode[]>();
  for (const node of nodes) {
    const key = node.parentId;
    children.set(key, [...(children.get(key) ?? []), node]);
  }
  const branch = (parentId: string | null): ExplorerNode[] =>
    (children.get(parentId) ?? []).map((node) => {
      const entry = { id: node.id, title: node.title, archived: node.archived };
      if (node.kind === 'entry')
        return {
          ...entry,
          kind: 'knowledge-entry',
          detail: 'r' + node.revisionNo,
        };
      const nested = branch(node.id);
      const count =
        node.entryCount +
        nested.reduce(
          (n, item) => n + (typeof item.count === 'number' ? item.count : 0),
          0,
        );
      return {
        ...entry,
        kind: 'knowledge-space',
        branch: true,
        children: nested,
        ...(complete ? { count } : {}),
      };
    });
  return branch(null);
}

function KnowledgeReferences({
  revision,
}: {
  revision: EntryReply['revision'];
}) {
  const { configurationRefs, sourceRefs } = revision.content;
  return (
    <details>
      <summary>
        来源与配置引用 · {sourceRefs.length + configurationRefs.length}
      </summary>
      {sourceRefs.length === 0 && configurationRefs.length === 0 && (
        <p>此修订没有记录引用。</p>
      )}
      {sourceRefs.map((ref, index) => (
        <p key={index}>
          {ref.kind === 'url' ? (
            <a href={ref.url} target="_blank" rel="noreferrer">
              {ref.url}
            </a>
          ) : ref.kind === 'file' ? (
            '文件 · ' + businessNumber(ref.fileId)
          ) : ref.kind === 'requirementVersion' ? (
            '需求资料 · ' + businessNumber(ref.requirementVersionId)
          ) : (
            '项目知识 · ' +
            businessNumber(ref.entryId) +
            (ref.revisionId ? ' · 修订 ' + businessNumber(ref.revisionId) : '')
          )}
          {ref.note && ' · ' + ref.note}
        </p>
      ))}
      {configurationRefs.map((ref) => (
        <p key={ref.configurationId}>
          配置 · {businessNumber(ref.configurationId)}
          {ref.description && ' · ' + ref.description}
        </p>
      ))}
    </details>
  );
}
export function KnowledgePage({ project }: { project: Project }) {
  const [catalog, setCatalog] = useState<{ key: string; nodes: KNode[] }>();
  const [matches, setMatches] = useState<{ key: string; nodes: KNode[] }>();
  const [selectedId, setSelectedId] = useState<string>();
  const [entryResult, setEntryResult] = useState<EntryReply>();
  const [linkedRevision, setLinkedRevision] = useState<{
    entryId: string;
    revisionId: string;
  }>();
  const [query, setQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [editor, setEditor] = useState<{
    target: Target;
    existing?: EntryReply;
    initialSpaceId: string;
  }>();
  const [spaceEditor, setSpaceEditor] = useState<{
    target: Target;
    existing?: SpaceFields;
    initialParentId?: string;
  }>();
  const [history, setHistory] = useState<{
    target: Target;
    entryId: string;
    restoreMode?: boolean;
  }>();
  const [remove, setRemove] = useState<{
    target: Target;
    entry: KnowledgeIndexItem;
  }>();
  const [moving, setMoving] = useState<KNode>();
  const [archiving, setArchiving] = useState<{
    node: KNode;
    action: 'archive' | 'restore';
  }>();
  const [deletingSpace, setDeletingSpace] =
    useState<Extract<KNode, { kind: 'space' }>>();
  const [compare, setCompare] = useState<{
    target: Target;
    initialSpaceId: string;
    text?: string;
    comparison?: Comparison;
  }>();
  const [linkedHash, setLinkedHash] = useState(routeLocation.hash);
  const [exporting, setExporting] = useState<Project>();
  const currentProject = useRef(project.id);
  currentProject.current = project.id;
  useEffect(() => {
    const follow = () => setLinkedHash(routeLocation.hash);
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(linkedHash.split('?')[1]);
    const raw = params.get('comparisonId');
    if (!raw) return;
    const id = idSchema.safeParse(raw);
    if (!id.success) {
      setError('知识比较链接的标识无效。');
      return;
    }
    if (params.get('projectId') !== project.id) {
      setError('此比较链接的项目当前不可访问或尚未选中。');
      return;
    }
    const abort = new AbortController();
    void api(
      `${base(project.id)}/comparisons/${id.data}`,
      { signal: abort.signal },
      knowledgeComparisonResponseSchema,
    )
      .then((result) => {
        if (!abort.signal.aborted)
          setCompare({
            target: { project, session: crypto.randomUUID() },
            initialSpaceId: result.comparison.spaceId,
            comparison: result.comparison,
          });
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      });
    return () => abort.abort();
  }, [project, linkedHash]);
  const keyword = query.trim();
  const treeKey = JSON.stringify([
    project.id,
    includeArchived,
    includeDeleted,
    refresh,
  ]);
  const searchKey = JSON.stringify([treeKey, keyword]);
  const nodes = catalog?.key === treeKey ? catalog.nodes : [];
  const filtered = keyword
    ? matches?.key === searchKey
      ? matches.nodes
      : []
    : nodes;
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams({
      includeArchived: String(includeArchived),
      includeDeleted: String(includeDeleted),
      limit: String(knowledgeTreeLimit),
    });
    async function fetchTree(term: string) {
      const request = new URLSearchParams(params);
      if (term) request.set('query', term);
      const result = await api(
        base(project.id) + '/tree?' + request,
        { signal: abort.signal },
        knowledgeTreeResponseSchema,
      );
      if (result.nodes.some((node) => node.projectId !== project.id))
        throw Error('知识目录所属项目已变化，请刷新。');
      return result.nodes;
    }
    async function loadTree() {
      try {
        const [all, result] = await Promise.all([
          catalog?.key === treeKey ? catalog.nodes : fetchTree(''),
          keyword ? fetchTree(keyword) : undefined,
        ]);
        if (abort.signal.aborted) return;
        if (catalog?.key !== treeKey) setCatalog({ key: treeKey, nodes: all });
        if (result) setMatches({ key: searchKey, nodes: result });
        const visible = result ?? all;
        setSelectedId((current) => {
          const retained = visible.find((item) => item.id === current);
          if (
            retained &&
            (!keyword ||
              retained.kind === 'entry' ||
              retained.title
                .toLocaleLowerCase()
                .includes(keyword.toLocaleLowerCase()))
          )
            return current;
          return (
            visible.find((item) => item.kind === 'entry')?.id ??
            visible.find((item) =>
              item.title
                .toLocaleLowerCase()
                .includes(keyword.toLocaleLowerCase()),
            )?.id ??
            visible[0]?.id
          );
        });
      } catch (failure) {
        if (!abort.signal.aborted) setError(describeError(failure));
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }
    const timer = setTimeout(() => void loadTree(), keyword ? 190 : 0);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [treeKey, searchKey]);
  const selected = filtered.find((node) => node.id === selectedId);
  const activeRevision =
    linkedRevision?.entryId === selected?.id
      ? linkedRevision?.revisionId
      : selected?.revisionId;
  const selectedEntry =
    entryResult &&
    entryResult.entry.id === selected?.id &&
    entryResult.entry.projectId === project.id &&
    entryResult.revision.entryId === selected.id &&
    entryResult.revision.id === activeRevision
      ? entryResult
      : undefined;
  useEffect(() => {
    setEntryResult(undefined);
    if (!selected || selected.kind !== 'entry' || selected.deleted) return;
    const revisionId =
      linkedRevision?.entryId === selected.id
        ? linkedRevision.revisionId
        : selected.revisionId;
    const abort = new AbortController();
    void api(
      `${base(project.id)}/entries/${selected.id}?revisionId=${encodeURIComponent(revisionId)}`,
      { signal: abort.signal },
      knowledgeEntryResponseSchema,
    )
      .then((result) => {
        if (abort.signal.aborted) return;
        if (
          result.entry.id !== selected.id ||
          result.revision.id !== revisionId ||
          result.entry.projectId !== project.id ||
          result.revision.entryId !== selected.id
        )
          throw Error('知识修订与所选条目不匹配，请重新读取。');
        setEntryResult(result);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      });
    return () => abort.abort();
  }, [
    linkedRevision,
    project.id,
    selected?.id,
    selected?.revisionId,
    selected?.deleted,
  ]);
  function changed(target: Project) {
    if (currentProject.current === target.id) setRefresh((value) => value + 1);
  }
  function edit(node: Extract<KNode, { kind: 'entry' }>) {
    const target = { project, session: crypto.randomUUID() };
    void api(
      `${base(project.id)}/entries/${node.id}`,
      {},
      knowledgeEntryResponseSchema,
    )
      .then((existing) => {
        if (currentProject.current === target.project.id)
          setEditor({
            target,
            existing,
            initialSpaceId: existing.entry.spaceId,
          });
      })
      .catch((failure) => setError(describeError(failure)));
  }
  function prepareRemove(node: Extract<KNode, { kind: 'entry' }>) {
    const target = { project, session: crypto.randomUUID() };
    void api(
      `${base(project.id)}/entries/${node.id}/history`,
      {},
      knowledgeHistoryResponseSchema,
    )
      .then((result) => setRemove({ target, entry: result.entry }))
      .catch((failure) => setError(describeError(failure)));
  }
  function followKnowledgeLink(href: string) {
    const parsed = new URL(href, window.location.href);
    if (!parsed.hash.startsWith('#knowledge?')) {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
    const params = new URLSearchParams(parsed.hash.split('?')[1]);
    const entryId = params.get('entryId');
    const revisionId = params.get('revisionId');
    if (
      !entryId ||
      (params.get('projectId') && params.get('projectId') !== project.id)
    )
      return;
    const target = nodes.find(
      (node): node is Extract<KNode, { kind: 'entry' }> =>
        node.id === entryId && node.kind === 'entry',
    );
    if (!target) {
      setError('目标知识当前未加载、已失权或不在所选筛选范围。');
      return;
    }
    if (revisionId && !idSchema.safeParse(revisionId).success) {
      setError('知识链接中的修订标识无效。');
      return;
    }
    if (!filtered.some((node) => node.id === target.id)) setQuery('');
    setSelectedId(target.id);
    setLinkedRevision({
      entryId: target.id,
      revisionId: revisionId ?? target.revisionId,
    });
  }
  const selectedSpace = selected?.kind === 'space' ? selected : undefined;
  const initialSpaceId =
    selected?.kind === 'space' ? selected.id : (selected?.parentId ?? '');
  function referenceKnowledge() {
    const owner = currentIdentityOwner(),
      entry = selectedEntry;
    if (
      !owner ||
      !selected ||
      selected.kind !== 'entry' ||
      !entry ||
      entry.entry.id !== selected.id ||
      entry.revision.entryId !== selected.id ||
      entry.revision.deleted ||
      selected.archived ||
      selected.deleted ||
      selected.projectId !== project.id
    )
      return;
    requestNavigation(() => {
      if (currentIdentityOwner() !== owner) return;
      const key = 'new:detached:' + crypto.randomUUID();
      workspaceDrafts(owner).set(key, {
        content: '',
        references: [
          {
            id: crypto.randomUUID(),
            label: entry.revision.content.title,
            note: '项目知识 · r' + entry.revision.revisionNo,
            reference: pinKnowledgeReference(
              { id: entry.entry.id, revisionId: entry.revision.id },
              'authorizedRelevantTestData',
            ),
          },
        ],
        operationTarget: { projectId: project.id },
      });
      routeLocation.hash =
        'workspace?' +
        new URLSearchParams({ projectId: project.id, draft: key }).toString();
    });
  }
  const treeNodes = explorerNodes(filtered);
  const folderItems = selectedSpace
    ? filtered.filter((child) => child.parentId === selectedSpace.id)
    : [];
  const entryNodes = nodes.filter(
    (node): node is Extract<KNode, { kind: 'entry' }> =>
      node.kind === 'entry' && !node.deleted,
  );
  function nodeMenu(explorerNode: Pick<ExplorerNode, 'id'>, inHeader = false) {
    const node = filtered.find((candidate) => candidate.id === explorerNode.id);
    if (!node) return null;
    const items =
      node.kind === 'space'
        ? [
            ...(!node.archived
              ? [
                  { key: 'entry', label: '新增知识' },
                  { key: 'create', label: '新建子知识库' },
                  { key: 'edit', label: '编辑目录' },
                  { key: 'move', label: '移动目录' },
                  { key: 'archive', label: '归档目录' },
                ]
              : [{ key: 'restore', label: '恢复目录' }]),
            { key: 'delete', label: '删除空子库', danger: true },
          ]
        : [
            ...(!node.deleted
              ? [
                  ...(node.archived
                    ? [{ key: 'view', label: '只读查看' }]
                    : [{ key: 'edit', label: '查看 / 编辑' }]),
                  ...(!node.archived
                    ? [
                        { key: 'move', label: '移动知识' },
                        { key: 'archive', label: '归档知识' },
                      ]
                    : [{ key: 'restore', label: '恢复知识' }]),
                ]
              : []),
            { key: 'history', label: '版本历史' },
            ...(!node.deleted && !node.archived
              ? [{ key: 'delete', label: '删除知识', danger: true }]
              : []),
          ];
    return (
      <Dropdown
        classNames={{ root: 'compact-action-menu' }}
        trigger={['click']}
        menu={{
          items,
          onClick: ({ key }) => {
            if (key === 'entry' && node.kind === 'space' && !node.archived)
              setEditor({
                target: { project, session: crypto.randomUUID() },
                initialSpaceId: node.id,
              });
            if (key === 'create' && node.kind === 'space')
              setSpaceEditor({
                target: { project, session: crypto.randomUUID() },
                initialParentId: node.id,
              });
            if (key === 'edit')
              node.kind === 'space'
                ? setSpaceEditor({
                    target: { project, session: crypto.randomUUID() },
                    existing: {
                      id: node.id,
                      name: node.title,
                      description: node.summary,
                      rowVersion: node.rowVersion,
                    },
                  })
                : edit(node);
            if (key === 'view') {
              setSelectedId(node.id);
              setLinkedRevision(undefined);
            }
            if (key === 'move') setMoving(node);
            if (key === 'archive' || key === 'restore')
              setArchiving({ node, action: key });
            if (key === 'history' && node.kind === 'entry')
              setHistory({
                target: { project, session: crypto.randomUUID() },
                entryId: node.id,
              });
            if (key === 'delete')
              node.kind === 'space'
                ? setDeletingSpace(node)
                : prepareRemove(node);
          },
        }}
      >
        <button
          className="iconbtn"
          type="button"
          title={inHeader ? '更多操作' : '目录操作'}
          aria-label={
            (inHeader ? '更多操作 · ' : '') +
            node.title +
            (inHeader ? '' : '操作')
          }
        >
          <AppIcon name="more" />
        </button>
      </Dropdown>
    );
  }
  return (
    <div className="knowledge-page">
      <PageHeading
        primaryLayout
        title="项目知识"
        actions={
          <>
            <Button
              icon="download"
              disabled={loading || !entryNodes.length}
              onClick={() => setExporting(project)}
            >
              导出知识包
            </Button>
            <Button
              icon="upload"
              onClick={() =>
                setCompare({
                  target: { project, session: crypto.randomUUID() },
                  initialSpaceId,
                })
              }
            >
              导入并比较
            </Button>
            <Button
              kind="primary"
              icon="plus"
              onClick={() =>
                setEditor({
                  target: { project, session: crypto.randomUUID() },
                  initialSpaceId,
                })
              }
            >
              新增知识
            </Button>
          </>
        }
      />
      <div className="row wrap mb knowledge-filters">
        <label className="field-label grow">
          <span className="night-knowledge-label">
            检索标题、标签、路径或正文
          </span>
          <input
            className="field"
            value={query}
            maxLength={200}
            type="search"
            onChange={(event) => {
              if (event.target.value.trim() !== keyword) setMatches(undefined);
              setQuery(event.target.value);
              setLinkedRevision(undefined);
            }}
            placeholder="搜索标题、标签、路径或正文"
          />
        </label>
        <FilterToggle
          label="显示已归档"
          checked={includeArchived}
          onChange={setIncludeArchived}
        />
        <FilterToggle
          label="显示已删除条目"
          checked={includeDeleted}
          onChange={setIncludeDeleted}
        />
        <Button
          icon="plus"
          onClick={() =>
            setSpaceEditor({
              target: { project, session: crypto.randomUUID() },
              ...(selectedSpace ? { initialParentId: selectedSpace.id } : {}),
            })
          }
        >
          新增子库
        </Button>
      </div>
      {error && (
        <Notice error>
          {error}
          <Button
            kind="small"
            disabled={loading}
            onClick={() => setRefresh((value) => value + 1)}
          >
            重新读取知识树
          </Button>
        </Notice>
      )}
      <div className="knowledge-tree-layout">
        <section className="knowledge-tree-panel">
          <div className="knowledge-tree-head">
            <strong>知识目录</strong>
            <span className="caption">{loading ? '正在读取…' : ''}</span>
            <Button
              icon="plus"
              kind="small"
              aria-label="新建根级子知识库"
              title="新建根级子知识库"
              onClick={() =>
                setSpaceEditor({
                  target: { project, session: crypto.randomUUID() },
                })
              }
            />
          </div>
          <ExplorerTree
            nodes={treeNodes}
            key={treeKey}
            revealMatches={Boolean(keyword)}
            selected={selected?.id ?? null}
            onSelect={(id) => {
              setSelectedId(id);
              setLinkedRevision(undefined);
            }}

            label="项目知识目录"
            renderAction={nodeMenu}
            emptyText={
              loading ? '正在检索…' : keyword ? '0 个结果' : '暂无项目知识'
            }
          />
        </section>
        <section className="knowledge-detail-panel">
          {!selected ? (
            <div className="empty">
              <Icon name="book" />
              <h2>
                {loading
                  ? '正在读取知识…'
                  : error
                    ? '暂时无法读取知识'
                    : keyword
                      ? '未找到匹配的知识'
                      : '暂无项目知识'}
              </h2>
              {keyword ? (
                <Button onClick={() => setQuery('')}>查看全部知识</Button>
              ) : (
                !loading && !error && <p>可以新增知识或导入比较。</p>
              )}
            </div>
          ) : (
            <>
              <div className="knowledge-detail-head">
                <div className="between night-knowledge-actions">
                  <div className="caption grow">
                    {selected.path
                      .filter((item) => item.id !== selected.id)
                      .map((item) => (
                        <span key={item.id}>
                          <button
                            type="button"
                            className="night-path-button"
                            onClick={() => {
                              setLinkedRevision(undefined);
                              setSelectedId(item.id);
                            }}
                          >
                            {item.title}
                          </button>{' '}
                          /{' '}
                        </span>
                      ))}
                  </div>
                  {selected.kind === 'entry' && (
                    <Button
                      kind="small"
                      onClick={() =>
                        setHistory({
                          target: { project, session: crypto.randomUUID() },
                          entryId: selected.id,
                          restoreMode: selected.deleted,
                        })
                      }
                    >
                      <AppIcon name="clock" />
                      {selected.deleted ? '恢复条目' : '版本历史'}
                    </Button>
                  )}
                  {nodeMenu(selected, true)}
                </div>
                <h2>
                  {selectedEntry?.revision.content.title ?? selected.title}
                </h2>
                <div className="row wrap">
                  {selected.kind === 'entry' && (
                    <span className="caption">
                      修订 r
                      {selectedEntry?.revision.revisionNo ??
                        selected.revisionNo}
                      {selectedEntry &&
                        ' · ' + date(selectedEntry.revision.createdAt)}
                      {selectedEntry &&
                        selectedEntry.revision.id !== selected.revisionId &&
                        ' · 历史只读'}
                    </span>
                  )}
                  {(selectedEntry?.revision.content.tags ?? selected.tags).map(
                    (tag) => (
                      <span key={tag} className="badge">
                        {tag}
                      </span>
                    ),
                  )}
                  {selected.archived && (
                    <span className="badge amber">已归档</span>
                  )}
                  {selected.deleted && (
                    <span className="badge red">已删除</span>
                  )}
                </div>
              </div>
              <div className="knowledge-detail-body">
                {selected.kind === 'space' ? (
                  <>
                    <p>{selected.summary || '这个目录还没有说明。'}</p>
                    <p className="caption">
                      {keyword && '匹配结果 · '}
                      {
                        folderItems.filter((node) => node.kind === 'space')
                          .length
                      }{' '}
                      个子目录 ·{' '}
                      {
                        folderItems.filter((node) => node.kind === 'entry')
                          .length
                      }{' '}
                      条知识
                    </p>
                    <div className="night-knowledge-children">
                      {folderItems.map((child) => (
                        <button
                          type="button"
                          key={child.id}
                          onClick={() => {
                            setLinkedRevision(undefined);
                            setSelectedId(child.id);
                          }}
                        >
                          <AppIcon
                            name={
                              child.kind === 'space' ? 'folder-closed' : 'book'
                            }
                          />
                          <span>
                            <strong>{child.title}</strong>
                            <small>{child.summary}</small>
                          </span>
                          <small>
                            {child.deleted
                              ? '已删除 · '
                              : child.archived
                                ? '已归档 · '
                                : ''}
                            {child.kind === 'entry'
                              ? 'r' + child.revisionNo
                              : '子知识库'}
                          </small>
                          <AppIcon name="arrow" />
                        </button>
                      ))}
                    </div>
                  </>
                ) : selected.deleted ? (
                  <Notice>此条目已删除，可从版本历史恢复。</Notice>
                ) : selectedEntry ? (
                  <>
                    <MarkdownDocumentPreview
                      text={
                        selectedEntry.revision.content.body ||
                        '此修订没有正文。'
                      }
                      onLink={followKnowledgeLink}
                    />
                    <div className="night-knowledge-index">
                      <small>索引摘要</small>
                      <p>
                        {selectedEntry.revision.content.summary ||
                          '尚未填写索引摘要。'}
                      </p>
                      <KnowledgeReferences
                        key={selectedEntry.revision.id}
                        revision={selectedEntry.revision}
                      />
                    </div>
                    {!selected.archived && !selectedEntry.revision.deleted && (
                      <div className="row wrap">
                        <Button kind="primary" onClick={referenceKnowledge}>
                          <AppIcon name="spark" />
                          引用到对话
                        </Button>
                        {selectedEntry.revision.id === selected.revisionId && (
                          <>
                            <Button onClick={() => edit(selected)}>
                              <AppIcon name="edit" />
                              编辑知识
                            </Button>
                            <Button onClick={() => setMoving(selected)}>
                              <AppIcon name="folder-closed" />
                              移动
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="caption">{error || '正在读取正文…'}</p>
                )}
              </div>
            </>
          )}
        </section>
      </div>
      {editor && (
        <EntryEditor
          key={editor.target.session}
          {...editor}
          onClose={() => setEditor(undefined)}
          onSaved={() => {
            changed(editor.target.project);
            setEditor(undefined);
          }}
          onCompare={(target, id, text) => {
            setEditor(undefined);
            setCompare({
              target: { ...target, session: crypto.randomUUID() },
              initialSpaceId: id,
              text,
            });
          }}
        />
      )}
      {spaceEditor && (
        <SpaceEditor
          key={spaceEditor.target.session}
          {...spaceEditor}
          onClose={() => setSpaceEditor(undefined)}
          onSaved={() => {
            changed(spaceEditor.target.project);
            setSpaceEditor(undefined);
          }}
        />
      )}
      {history && (
        <HistoryDialog
          key={history.target.session}
          {...history}
          onClose={() => setHistory(undefined)}
          onChanged={() => changed(history.target.project)}
        />
      )}
      {remove && (
        <RemoveDialog
          key={remove.target.session}
          {...remove}
          onClose={() => setRemove(undefined)}
          onSaved={() => {
            changed(remove.target.project);
            setRemove(undefined);
          }}
        />
      )}
      {moving && (
        <MoveKnowledgeDialog
          target={{ project, session: crypto.randomUUID() }}
          node={moving}
          nodes={nodes}
          onClose={() => setMoving(undefined)}
          onSaved={() => {
            changed(project);
            setMoving(undefined);
          }}
        />
      )}
      {archiving && (
        <ArchiveKnowledgeDialog
          target={{ project, session: crypto.randomUUID() }}
          node={archiving.node}
          action={archiving.action}
          onClose={() => setArchiving(undefined)}
          onSaved={() => {
            changed(project);
            setArchiving(undefined);
          }}
        />
      )}
      {deletingSpace && (
        <DeleteSpaceDialog
          target={{ project, session: crypto.randomUUID() }}
          node={deletingSpace}
          onClose={() => setDeletingSpace(undefined)}
          onSaved={() => {
            changed(project);
            setDeletingSpace(undefined);
          }}
        />
      )}
      {compare && (
        <CompareDialog
          key={compare.target.session}
          target={compare.target}
          initialSpaceId={compare.initialSpaceId}
          {...(compare.text ? { initialText: compare.text } : {})}
          {...(compare.comparison
            ? { initialComparison: compare.comparison }
            : {})}
          onClose={() => {
            setCompare(undefined);
            if (compare.comparison) {
              const query = new URLSearchParams(
                routeLocation.hash.split('?')[1],
              );
              query.delete('comparisonId');
              routeLocation.replaceState(
                null,
                '',
                `${window.location.pathname}${window.location.search}#knowledge?${query}`,
              );
              setLinkedHash(routeLocation.hash);
            }
          }}
          onChanged={() => changed(compare.target.project)}
        />
      )}
      {exporting && (
        <ExportDialog
          project={exporting}
          entries={nodes}
          onClose={() => setExporting(undefined)}
        />
      )}
    </div>
  );
}
