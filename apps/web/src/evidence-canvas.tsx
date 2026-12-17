import { businessReference } from './business-numbers';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, Space } from 'antd';
import { PaperClipOutlined, PictureOutlined } from '@ant-design/icons';
import {
  evidenceDocumentReferences,
  type EvidenceDocumentFile,
} from '../../../packages/contracts/src/evidence-document';
import { reviewEvidenceImageMediaTypes } from '../../../packages/contracts/src/issues';
import { describeError } from './api';
import { uploadProjectFile } from './file-channel';
import { readInlineComposer } from './inline-composer';
import './evidence-canvas.css';

export type CanvasValue = { body: string; files: EvidenceDocumentFile[] };
export const emptyCanvas: CanvasValue = { body: '', files: [] };

function filePath(id: string) {
  return '/api/v1/files/' + encodeURIComponent(id) + '/content';
}
function imageFile(mediaType: string) {
  return reviewEvidenceImageMediaTypes.some((type) => type === mediaType);
}
function videoFile(mediaType: string) {
  return mediaType === 'video/mp4' || mediaType === 'video/webm';
}

export function canvasFileReference(
  file: EvidenceDocumentFile,
  image = imageFile(file.mediaType),
) {
  const label =
    file.originalName
      .replace(/[\r\n\[\]\\]/g, ' ')
      .trim()
      .slice(0, 512) || '附件';
  return (image ? '![' : '[') + label + '](evidence:' + file.fileId + ')';
}

export function EvidenceCanvasPreview({
  value,
  passive = false,
  compact = false,
}: {
  value: CanvasValue;
  passive?: boolean;
  compact?: boolean;
}) {
  const [viewing, setViewing] = useState<EvidenceDocumentFile>();
  const files = new Map(value.files.map((file) => [file.fileId, file]));
  const content = [];
  let offset = 0;
  for (const ref of evidenceDocumentReferences(value.body)) {
    const file = files.get(ref.fileId);
    content.push(value.body.slice(offset, ref.start));
    const item =
      ref.image && file?.fileAvailable ? (
        <img
          src={filePath(businessReference(file.fileId))}
          alt={ref.label}
          loading="lazy"
        />
      ) : (
        <span>
          {ref.label}
          {file?.fileAvailable ? '' : '（暂不可读取）'}
        </span>
      );
    const className = ref.image
      ? 'evidence-canvas-thumb'
      : 'evidence-canvas-file';
    content.push(
      passive || !file?.fileAvailable ? (
        <span key={ref.start} className={className}>
          {item}
        </span>
      ) : ref.image || videoFile(file.mediaType) ? (
        <button
          key={ref.start}
          type="button"
          aria-label={(ref.image ? '查看原图 ' : '查看录像 ') + ref.label}
          className={className}
          onClick={() => setViewing(file)}
        >
          {item}
        </button>
      ) : (
        <a
          key={ref.start}
          className={className}
          href={filePath(businessReference(file.fileId))}
          download={file.originalName}
        >
          <PaperClipOutlined /> {item}
        </a>
      ),
    );
    offset = ref.end;
  }
  content.push(value.body.slice(offset));
  return (
    <div className={'evidence-canvas-preview' + (compact ? ' compact' : '')}>
      {content}
      {viewing && (
        <EvidenceMedia file={viewing} onClose={() => setViewing(undefined)} />
      )}
    </div>
  );
}

function EvidenceMedia({
  file,
  onClose,
}: {
  file: EvidenceDocumentFile;
  onClose: () => void;
}) {
  return (
    <Modal
      open
      title={file.originalName}
      width={880}
      zIndex={1300}
      onCancel={onClose}
      footer={null}
    >
      {videoFile(file.mediaType) ? (
        <video
          className="evidence-canvas-original"
          src={filePath(businessReference(file.fileId))}
          controls
          preload="metadata"
          aria-label={file.originalName}
        />
      ) : (
        <img
          className="evidence-canvas-original"
          src={filePath(businessReference(file.fileId))}
          alt={file.originalName}
        />
      )}
    </Modal>
  );
}

function atom(
  ref: ReturnType<typeof evidenceDocumentReferences>[number],
  raw: string,
  file?: EvidenceDocumentFile,
) {
  const span = document.createElement('span');
  span.className = ref.image
    ? 'evidence-canvas-thumb evidence-canvas-atom'
    : 'evidence-canvas-file evidence-canvas-atom';
  span.contentEditable = 'false';
  span.dataset.inlineRaw = raw;
  span.dataset.fileId = ref.fileId;
  const action = document.createElement('button');
  action.type = 'button';
  action.dataset.action = 'view';
  action.setAttribute(
    'aria-label',
    (ref.image
      ? '查看原图 '
      : file && videoFile(file.mediaType)
        ? '查看录像 '
        : '下载附件 ') + ref.label,
  );
  action.disabled = !file?.fileAvailable;
  if (ref.image && file?.fileAvailable) {
    const image = document.createElement('img');
    image.src = filePath(businessReference(file.fileId));
    image.alt = ref.label;
    image.draggable = false;
    action.append(image);
  } else
    action.textContent =
      ref.label + (file?.fileAvailable ? '' : '（暂不可读取）');
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.dataset.action = 'remove';
  remove.setAttribute('aria-label', '移除 ' + ref.label);
  remove.title = '移除 ' + ref.label;
  remove.textContent = '×';
  span.append(action, remove);
  return span;
}

function fragment(value: CanvasValue) {
  const markup = document.createDocumentFragment();
  const files = new Map(value.files.map((entry) => [entry.fileId, entry]));
  let offset = 0;
  for (const ref of evidenceDocumentReferences(value.body)) {
    markup.append(
      document.createTextNode(value.body.slice(offset, ref.start)),
      atom(ref, value.body.slice(ref.start, ref.end), files.get(ref.fileId)),
    );
    offset = ref.end;
  }
  markup.append(document.createTextNode(value.body.slice(offset)));
  return markup;
}
function updateLine(root: HTMLElement, body: string) {
  root.dataset.empty = String(!body.trim());
  root.querySelector('[data-inline-sentinel]')?.remove();
  if (body.endsWith('\n')) {
    const br = document.createElement('br');
    br.dataset.inlineSentinel = '';
    root.append(br);
  }
}
function render(root: HTMLElement, value: CanvasValue) {
  root.replaceChildren(fragment(value));
  updateLine(root, value.body);
}
function inside(root: HTMLElement, range: Range | undefined): range is Range {
  return Boolean(
    range &&
    root.contains(range.startContainer) &&
    root.contains(range.endContainer),
  );
}

export function EvidenceCanvasEditor({
  projectId,
  id,
  label,
  value = emptyCanvas,
  onChange,
  onBusy,
  large = false,
  bodyLimit = 20_000,
  placeholder,
  attachmentsLabel = '添加其他证据',
  pasteOnly = false,
  disabled = false,
}: {
  projectId: string;
  id: string;
  label: string;
  value?: CanvasValue;
  onChange?: (value: CanvasValue) => void;
  onBusy: (busy: boolean) => void;
  large?: boolean;
  bodyLimit?: number;
  placeholder?: string;
  attachmentsLabel?: string;
  pasteOnly?: boolean;
  disabled?: boolean;
}) {
  const editable = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const remembered = useRef<Range | undefined>(undefined);
  const pickerRange = useRef<Range | undefined>(undefined);
  const composing = useRef(false);
  const inFlight = useRef<AbortController | undefined>(undefined);
  const rendered = useRef<CanvasValue | undefined>(undefined);
  const current = useRef({ value, onChange, onBusy });
  current.current = { value, onChange, onBusy };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<EvidenceDocumentFile>();
  useEffect(
    () => () => {
      inFlight.current?.abort();
    },
    [],
  );
  useLayoutEffect(() => {
    const root = editable.current;
    if (!root || rendered.current === value) return;
    render(root, value);
    rendered.current = value;
    remembered.current = undefined;
  }, [value]);

  function remember() {
    const root = editable.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (inside(root, range)) remembered.current = range.cloneRange();
  }
  function where(root: HTMLElement, preferred?: Range) {
    if (inside(root, preferred)) return preferred.cloneRange();
    remember();
    if (inside(root, remembered.current))
      return remembered.current.cloneRange();
    const end = document.createRange();
    end.selectNodeContents(root);
    end.collapse(false);
    return end;
  }
  function focus(root: HTMLElement, range: Range) {
    root.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    remembered.current = range.cloneRange();
  }
  function emit(files = current.current.value.files) {
    const root = editable.current;
    if (!root) return;
    const body = readInlineComposer(root);
    const references = evidenceDocumentReferences(body);
    if (body.length > bodyLimit || references.length > 100) {
      setError(`画板最多 ${bodyLimit} 字符和 100 个附件引用。`);
      render(root, rendered.current ?? current.current.value);
      remembered.current = undefined;
      return;
    }
    updateLine(root, body);
    const used = new Set(references.map(({ fileId }) => fileId));
    const next = { body, files: files.filter((file) => used.has(file.fileId)) };
    rendered.current = next;
    current.current.onChange?.(next);
  }
  function insert(
    part: DocumentFragment,
    preferred?: Range,
    files?: EvidenceDocumentFile[],
  ) {
    const root = editable.current,
      last = part.lastChild;
    if (!root || !last) return;
    const range = where(root, preferred);
    range.deleteContents();
    range.insertNode(part);
    if (last.nodeType === Node.TEXT_NODE)
      range.setStart(last, last.textContent?.length ?? 0);
    else range.setStartAfter(last);
    range.collapse(true);
    focus(root, range);
    emit(files);
  }
  function insertText(text: string) {
    const part = document.createDocumentFragment();
    part.append(document.createTextNode(text.replace(/\r\n?/g, '\n')));
    insert(part);
  }
  function choose(image: boolean) {
    const root = editable.current;
    if (!root || !picker.current || disabled || inFlight.current) return;
    pickerRange.current = where(root);
    picker.current.accept = image
      ? reviewEvidenceImageMediaTypes.join(',')
      : '';
    picker.current.click();
  }
  async function add(files: File[], preferred?: Range) {
    if (disabled || !files.length || !editable.current || inFlight.current)
      return;
    const point = where(editable.current, preferred);
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    current.current.onBusy(true);
    setError('');
    const added: EvidenceDocumentFile[] = [];
    try {
      for (const file of files) {
        try {
          const receipt = await uploadProjectFile(
            projectId,
            file,
            crypto.randomUUID(),
            undefined,
            { signal: controller.signal },
          );
          added.push({
            fileId: receipt.id,
            originalName: receipt.originalName,
            mediaType: receipt.mediaType,
            fileAvailable: true,
            downloadPath: filePath(receipt.id),
          });
        } catch (failure: unknown) {
          if (controller.signal.aborted) return;
          setError(file.name + ' · ' + describeError(failure));
        }
      }
      if (added.length && !controller.signal.aborted) {
        const body = added
          .map((file) => canvasFileReference(file))
          .join('\n\n');
        const selected = where(editable.current, point);
        const preceding = document.createRange();
        preceding.selectNodeContents(editable.current);
        preceding.setEnd(selected.startContainer, selected.startOffset);
        const gap = preceding.toString().trimEnd() ? '\n\n' : '';
        insert(
          fragment({ body: gap + body + '\n\n', files: added }),
          selected,
          [...current.current.value.files, ...added],
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        current.current.onBusy(false);
      }
      pickerRange.current = undefined;
      if (picker.current) picker.current.value = '';
      inFlight.current = undefined;
    }
  }
  return (
    <div className={'evidence-canvas-editor' + (large ? ' large' : '')}>
      <div className="evidence-canvas-border">
        {!pasteOnly && (
          <Space wrap size={6} className="evidence-canvas-tools">
            <Button
              size="small"
              type="text"
              icon={<PictureOutlined />}
              loading={busy}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(true)}
            >
              插入截图
            </Button>
            <Button
              size="small"
              type="text"
              icon={<PaperClipOutlined />}
              disabled={disabled || busy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(false)}
            >
              {attachmentsLabel}
            </Button>
            <span className="caption">可直接粘贴截图</span>
            <input
              type="file"
              ref={picker}
              multiple
              className="evidence-canvas-picker"
              aria-label={label + '附件'}
              onChange={(e) =>
                void add(Array.from(e.target.files ?? []), pickerRange.current)
              }
            />
          </Space>
        )}
        <div
          id={id}
          ref={editable}
          role="textbox"
          aria-label={label}
          aria-multiline="true"
          aria-disabled={disabled || busy}
          contentEditable={!disabled && !busy}
          suppressContentEditableWarning
          className="evidence-canvas-body"
          data-placeholder={
            placeholder ??
            (large
              ? '填写人工复测步骤、输入和观察。'
              : '可补充复现步骤、观察或影响。')
          }
          onMouseUp={remember}
          onKeyUp={remember}
          onBlur={remember}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
            emit();
          }}
          onInput={() => {
            if (!composing.current) {
              remember();
              setError('');
              emit();
            }
          }}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !composing.current &&
              !e.nativeEvent.isComposing &&
              !(e.target instanceof HTMLButtonElement)
            ) {
              e.preventDefault();
              insertText('\n');
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            const files = Array.from(e.clipboardData.files);
            if (files.length) void add(files);
            else insertText(e.clipboardData.getData('text/plain'));
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void add(
              Array.from(e.dataTransfer.files),
              document.caretRangeFromPoint(e.clientX, e.clientY) ?? undefined,
            );
          }}
          onClick={(e) => {
            if (disabled || busy || !(e.target instanceof HTMLElement)) return;
            const control = e.target.closest('button[data-action]');
            const node = control?.closest<HTMLElement>('[data-file-id]');
            if (!control || !node || !editable.current) return;
            if (control.getAttribute('data-action') === 'view') {
              const file = current.current.value.files.find(
                (entry) => entry.fileId === node.dataset.fileId,
              );
              if (
                file &&
                (imageFile(file.mediaType) || videoFile(file.mediaType))
              )
                setViewing(file);
              else if (file) {
                const link = document.createElement('a');
                link.href = filePath(businessReference(file.fileId));
                link.download = file.originalName;
                link.click();
              }
            } else {
              const range = document.createRange();
              range.setStartBefore(node);
              range.collapse(true);
              node.remove();
              focus(editable.current, range);
              emit();
            }
          }}
        />
      </div>
      {error && <Alert type="warning" showIcon title={error} />}
      {viewing && (
        <EvidenceMedia file={viewing} onClose={() => setViewing(undefined)} />
      )}
    </div>
  );
}
