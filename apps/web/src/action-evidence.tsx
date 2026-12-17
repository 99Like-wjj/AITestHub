import { useMemo, useState } from 'react';
import { Alert, Button, Tag } from 'antd';
import type { ResultItem } from '../../../packages/contracts/src/domain';
import { humanText } from './business-numbers';
import { actionOwnership } from '../../../packages/contracts/src/evidence-ownership';
import { EvidenceGallery, type EvidenceGalleryItem } from './evidence-gallery';
import { EvidenceViewer } from './evidence-viewer';
import { conversationSummary } from './evidence-text';
import { usePrivateFilePreview } from './private-file-preview';

type Action = NonNullable<ResultItem['actionEvidence']>['actions'][number];
const gapLabels = {
  notCaptured: '未采集',
  incomplete: '未采齐',
  pendingUpload: '待上传',
  uploadFailed: '上传失败',
};

function ConversationLink({
  item,
  eventIds,
}: {
  item: EvidenceGalleryItem;
  eventIds: readonly string[] | undefined;
}) {
  const [open, setOpen] = useState(false);
  const preview = usePrivateFilePreview(
    item.fileAvailable === false ? null : item.fileId,
  );
  const summary = useMemo(() => {
    if (preview.preview?.kind !== 'text' || !preview.file || !eventIds?.length)
      return undefined;
    return conversationSummary(
      preview.preview.text,
      preview.file.mediaType,
      eventIds,
    );
  }, [preview.preview, preview.file, eventIds]);
  return (
    <article className="result-review-panel">
      <strong>
        {humanText(
          item.originalName ?? preview.file?.originalName ?? 'AI 对话',
        )}
      </strong>
      {item.manifest.captureCompleteness !== 'full' && (
        <Tag color="warning">对话采集不完整</Tag>
      )}
      {!!item.relatedActions?.length && (
        <p className="caption">关联步骤 {item.relatedActions.join('、')}</p>
      )}
      {summary?.length ? (
        <div className="result-review-lines">
          {summary.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      ) : (
        <p className="caption">
          {preview.loading
            ? '读取对话中'
            : !eventIds?.length
              ? '未登记本步消息位置'
              : preview.error || preview.notice || '未找到本步的输入与回复'}
        </p>
      )}
      <Button
        size="small"
        onClick={() => setOpen(true)}
        disabled={item.fileAvailable === false}
      >
        查看完整对话
      </Button>
      {open && (
        <EvidenceViewer
          fileId={item.fileId}
          evidenceType="conversation"
          source={item.source}
          eventIds={eventIds}
          onClose={() => setOpen(false)}
        />
      )}
    </article>
  );
}

export function ActionEvidence({
  content,
  ordinal,
  evidence,
  onOpen,
}: {
  content: ResultItem;
  ordinal: number;
  evidence: readonly EvidenceGalleryItem[];
  onOpen: (item: EvidenceGalleryItem) => void;
}) {
  const ownership = useMemo(() => actionOwnership(content), [content]);
  const action: Action | undefined = content.actionEvidence?.actions.find(
    (entry) => entry.actionOrdinal === ordinal,
  );
  const refs = ownership.refs[ordinal - 1];
  const selected = evidence
    .filter((item) => refs?.has(item.manifest.localEvidenceId))
    .map((item) => ({
      ...item,
      relatedActions: ownership.owners.get(item.manifest.localEvidenceId),
    }));
  const main = selected.filter(
    (item) => item.manifest.localEvidenceId === action?.viewport?.evidenceRef,
  );
  const conversations = selected.filter(
    (item) => item.manifest.type === 'conversation',
  );
  const extra = selected.filter(
    (item) => !main.includes(item) && !conversations.includes(item),
  );
  const personal = extra.filter((item) => item.relatedActions?.length === 1);
  const common = extra.filter((item) => (item.relatedActions?.length ?? 0) > 1);
  const unresolved = (refs?.size ?? 0) - selected.length;
  return (
    <section
      className="result-review-content result-step-evidence"
      aria-label="本步证据"
    >
      {ownership.notice && <Alert type="info" title={ownership.notice} />}
      {!action && (
        <small className="caption">
          历史记录未登记本步独立视口主图，按原始关联展示。
        </small>
      )}
      {action?.viewport && (
        <>
          <h3>本步视口主图</h3>
          <EvidenceGallery
            items={main}
            onOpen={onOpen}
            emptyText="主图当前不可读取"
          />
          <small className="caption">
            视口 {action.viewport.width} × {action.viewport.height} · 原图{' '}
            {action.viewport.pixelWidth} × {action.viewport.pixelHeight} px
          </small>
        </>
      )}
      {action?.gaps?.map((gap, i) => (
        <Alert
          key={i}
          type="warning"
          title={`${gap.kind === 'viewport' ? '视口主图' : 'AI 对话'} · ${gapLabels[gap.state]}`}
          description={gap.reason}
        />
      ))}
      {unresolved > 0 && (
        <small className="caption">
          关联的 {unresolved} 份材料当前不可读取。
        </small>
      )}
      {conversations.map((item) => (
        <ConversationLink
          key={item.manifest.localEvidenceId}
          item={item}
          eventIds={
            action?.conversations?.find(
              (group) => group.evidenceRef === item.manifest.localEvidenceId,
            )?.eventIds
          }
        />
      ))}
      {!!personal.length && (
        <>
          <h3>本步辅助材料</h3>
          <EvidenceGallery items={personal} onOpen={onOpen} />
        </>
      )}
      {!!common.length && (
        <details>
          <summary>共用证据 · {common.length} 份</summary>
          <EvidenceGallery items={common} onOpen={onOpen} />
        </details>
      )}
      {!refs?.size && !action?.gaps?.length && (
        <small className="caption">未关联本步文件，请查看证据清单。</small>
      )}
    </section>
  );
}
