import { businessOptionLabel } from './business-numbers';
import { useEffect, useState } from 'react';
import { Alert, Button, Select, Skeleton, Space } from 'antd';
import type { z } from 'zod';
import type { PersonalResourcePageItem } from '../../../packages/contracts/src/conversations';
import {
  workspaceHistorySchema,
  fileCenterDetailSchema,
} from '../../../packages/contracts/src/agent-workspace';
import { api, describeError } from './api';
import { formatBeijingTime } from './beijing-time';
import { EditorDrawer } from './editor-drawer';
import { FilePreview, type PreviewEntry } from './file-preview';
import {
  PrivateFilePreviewContent,
  PrivateFilePreviewDownload,
  usePrivateFilePreview,
} from './private-file-preview';
import { fileKindLabels } from './file-display-status';
import { uiLayers } from './ui-layers';
import { subscribeIdentityChanges } from './identity-context';
import './personal-resources.css';

type ResourceHistory = z.infer<typeof workspaceHistorySchema>;

export function PersonalResourceView({
  resource,
  mode,
  onClose,
}: {
  resource: PersonalResourcePageItem;
  mode: 'versions' | 'preview';
  onClose: () => void;
}) {
  const [entryId, setEntryId] = useState(resource.workspaceLinks[0]?.entryId);
  const [history, setHistory] = useState<{
    data: ResourceHistory;
    conversationId: string;
  }>();
  const [error, setError] = useState<string>();
  const [entry, setEntry] = useState<PreviewEntry | null>(null);
  const [unlinkedPreview, setUnlinkedPreview] = useState(
    !entryId && mode === 'preview',
  );
  const raw = usePrivateFilePreview(unlinkedPreview ? resource.id : null);
  const links = [
    ...new Map(
      resource.workspaceLinks.map((link) => [link.entryId, link]),
    ).values(),
  ];
  const selected = history?.data.entry.id === entryId ? history : undefined;
  useEffect(() => subscribeIdentityChanges(onClose), [onClose]);
  useEffect(() => {
    if (!entryId) return;
    const source = resource.workspaceLinks.find(
      (link) => link.entryId === entryId,
    );
    if (!source) return;
    const abort = new AbortController(),
      options = { signal: abort.signal };
    const path = '/me/file-center/entries/' + entryId;
    setError(undefined);
    setHistory(undefined);
    void Promise.all([
      api(path, options, fileCenterDetailSchema),
      api(path + '/versions', options, workspaceHistorySchema),
    ])
      .then(([{ entry }, data]) => {
        if (abort.signal.aborted) return;
        const version = data.versions.find(
          (row) =>
            row.resourceId === resource.id && row.revision === source.revision,
        );
        if (
          !version ||
          version.sha256 !== resource.sha256 ||
          entry.id !== entryId ||
          entry.deletedAt ||
          data.entry.id !== entryId ||
          data.entry.deletedAt ||
          data.entry.rowVersion !== entry.rowVersion
        )
          throw Error('文件关联或版本已变化，请关闭后刷新列表。');
        setHistory({ data, conversationId: entry.conversationId });
        if (mode === 'preview') {
          if (!version.available) throw Error('此版本暂不可读取。');
          setEntry({ ...entry, ...version });
        }
      })
      .catch((failure: unknown) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      });
    return () => abort.abort();
  }, [entryId, resource, mode]);
  const closePreview = () => {
    if (mode === 'preview') onClose();
    else {
      setEntry(null);
      setUnlinkedPreview(false);
    }
  };
  return (
    <>
      {mode === 'versions' && (
        <EditorDrawer
          open
          width={590}
          zIndex={uiLayers.dialog}
          title="版本记录"
          onCancel={onClose}
          footer={<Button onClick={onClose}>关闭</Button>}
        >
          <h3>{resource.originalName}</h3>
          {links.length > 1 && (
            <Select
              labelRender={businessOptionLabel}
              aria-label="关联文件"
              value={entryId}
              onChange={setEntryId}
              options={links.map((link, index) => ({
                value: link.entryId,
                label: fileKindLabels[link.kind] + ' · ' + (index + 1),
              }))}
            />
          )}
          {error ? (
            <Alert type="warning" title={error} />
          ) : !entryId ? (
            <>
              <p>此原件没有可查看的工作区版本记录。</p>
              <Button
                disabled={resource.status !== 'verified'}
                onClick={() => setUnlinkedPreview(true)}
              >
                预览原件
              </Button>
            </>
          ) : !selected ? (
            <Skeleton active />
          ) : (
            <>
              <p className="caption">{selected.data.entry.path}</p>
              {selected.data.versions.map((version) => (
                <div className="personal-version-row" key={version.revision}>
                  <div>
                    <strong>版本 {version.revision}</strong>
                    {version.revision === selected.data.entry.revision &&
                      ' · 当前版本'}
                    {version.resourceId === resource.id && ' · 所选原件'}
                    <div className="caption">
                      {formatBeijingTime(version.createdAt, true)} ·{' '}
                      {BigInt(version.bytes).toLocaleString('zh-CN')} 字节
                    </div>
                  </div>
                  <Button
                    disabled={!version.available}
                    onClick={() =>
                      setEntry({
                        ...selected.data.entry,
                        ...version,
                        conversationId: selected.conversationId,
                      })
                    }
                  >
                    {version.available ? '预览' : '不可用'}
                  </Button>
                </div>
              ))}
            </>
          )}
        </EditorDrawer>
      )}
      {mode === 'preview' && !entry && !unlinkedPreview && (
        <EditorDrawer
          open
          width={850}
          zIndex={uiLayers.nestedDialog}
          title={resource.originalName}
          onCancel={onClose}
          footer={<Button onClick={onClose}>关闭</Button>}
        >
          {error ? <Alert type="error" title={error} /> : <Skeleton active />}
        </EditorDrawer>
      )}
      {unlinkedPreview && (
        <EditorDrawer
          open
          width={850}
          zIndex={uiLayers.nestedDialog}
          title={resource.originalName}
          onCancel={closePreview}
          footer={
            <Space>
              <Button onClick={closePreview}>关闭</Button>
              <PrivateFilePreviewDownload state={raw} />
            </Space>
          }
        >
          <PrivateFilePreviewContent state={raw} />
        </EditorDrawer>
      )}
      {entry && (
        <FilePreview
          entry={entry}
          entries={[entry]}
          onSelect={setEntry}
          onClose={closePreview}
        />
      )}
    </>
  );
}
