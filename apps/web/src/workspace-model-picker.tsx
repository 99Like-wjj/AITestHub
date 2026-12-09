import { useEffect, useState } from 'react';
import { Button, Empty, Popover, Slider, Spin } from 'antd';
import { CheckOutlined, DownOutlined, RightOutlined } from '@ant-design/icons';
import type { AvailableModelV2 } from '../../../packages/contracts/src/model-configuration-v2';
import { modelDisplayLabel, modelServiceCaption } from './model-display-label';

const effortNames: Record<string, string> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
};

export function WorkspaceModelPicker({
  models,
  model,
  effort,
  open,
  disabled,
  loading,
  saving,
  onOpenChange,
  onModel,
  onEffort,
}: {
  models: AvailableModelV2[];
  model: AvailableModelV2 | undefined;
  effort: string | null;
  open: boolean;
  disabled: boolean;
  loading: boolean;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onModel: (model: AvailableModelV2) => void;
  onEffort: (value: string | null) => void;
}) {
  const [choosingModel, setChoosingModel] = useState(false);
  useEffect(() => {
    if (!open) setChoosingModel(false);
  }, [open]);
  const [drag, setDrag] = useState<number | null>(null);
  useEffect(() => {
    setDrag(null);
  }, [model?.modelEntryId, model?.modelServiceId, open]);
  const levels = model?.effortValues ?? [];
  const choices = [null, ...levels];
  const index = Math.max(0, choices.indexOf(effort));
  const label = effort === null ? '默认' : (effortNames[effort] ?? effort);
  const choiceLabel = (position: number) => {
    const value = choices[position];
    return value ? (effortNames[value] ?? value) : '默认';
  };
  return (
    <Popover
      trigger="click"
      placement="topRight"
      open={open && !disabled}
      onOpenChange={(next) => {
        if (next && !model) setChoosingModel(true);
        onOpenChange(next);
      }}
      classNames={{ root: 'workspace-model-popover' }}
      content={
        choosingModel ? (
          <div
            className="workspace-model-list"
            role="menu"
            aria-label="选择模型"
          >
            <div className="workspace-model-heading">选择模型</div>
            {loading && <Spin size="small" />}
            {!models.length && !loading && (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="没有可用模型"
              />
            )}
            {models.map((entry) => (
              <button
                key={entry.modelServiceId + '/' + entry.modelEntryId}
                type="button"
                role="menuitemradio"
                aria-checked={
                  entry.modelEntryId === model?.modelEntryId &&
                  entry.modelServiceId === model?.modelServiceId
                }
                disabled={saving || !entry.available}
                className="workspace-model-row"
                onClick={() => {
                  onModel(entry);
                  setChoosingModel(false);
                }}
              >
                <span>
                  <strong>{modelDisplayLabel(entry)}</strong>
                  <small>
                    {modelServiceCaption(entry)}
                    {!entry.available ? ' · 缺少凭据' : ''}
                  </small>
                </span>
                {entry.modelEntryId === model?.modelEntryId &&
                  entry.modelServiceId === model?.modelServiceId && (
                    <CheckOutlined />
                  )}
              </button>
            ))}
          </div>
        ) : (
          <div className="workspace-effort-panel">
            <button
              type="button"
              className="workspace-model-summary"
              onClick={() => setChoosingModel(true)}
              aria-label="打开模型列表"
            >
              <strong>{label}</strong>
              <span>
                {model ? modelDisplayLabel(model) : '选择模型'}{' '}
                <RightOutlined />
              </span>
            </button>
            {levels.length ? (
              <Slider
                className="workspace-effort-slider"
                ariaLabelForHandle="模型思考强度，默认表示由模型服务决定"
                ariaValueTextFormatterForHandle={choiceLabel}
                min={0}
                max={choices.length - 1}
                step={1}
                value={drag ?? index}
                disabled={saving}
                dots
                marks={Object.fromEntries(
                  choices.map((_, position) => [
                    position,
                    {
                      label: '',
                      style: {},
                      title: choiceLabel(position),
                    },
                  ]),
                )}
                tooltip={{
                  formatter: (position) => choiceLabel(position ?? 0),
                }}
                onChange={setDrag}
                onChangeComplete={(position) => {
                  setDrag(null);
                  onEffort(choices[position] ?? null);
                }}
              />
            ) : (
              <div className="workspace-effort-note">使用模型服务默认参数</div>
            )}
          </div>
        )
      }
    >
      <Button
        type="text"
        disabled={disabled}
        className="composer-model-trigger"
        aria-label="本条消息模型与参数"
        title={model ? modelDisplayLabel(model) : '选择模型'}
      >
        <span className="composer-model-label">
          {model ? modelDisplayLabel(model) : '选择模型'}
          {model ? ` · ${label}` : ''}
        </span>
        <DownOutlined className="composer-model-chevron" aria-hidden="true" />
      </Button>
    </Popover>
  );
}
