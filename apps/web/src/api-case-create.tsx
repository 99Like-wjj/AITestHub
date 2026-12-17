import { businessOptionLabel } from './business-numbers';
import { Form, Input, Select } from 'antd';
import { useState } from 'react';
import type { ApiProjectScenario } from '../../../packages/contracts/src/api-automation';
import { EditorDrawer } from './editor-drawer';
import { useConfirmation } from './confirmation';

export interface CaseSeed {
  title: string;
  scenarioId: string | null;
}
export function CaseCreateDrawer({
  initial,
  scenes,
  ownerName,
  onClose,
  onCreate,
}: {
  initial: { kind: 'single' | 'scenario'; scenarioId: string | undefined };
  scenes: ApiProjectScenario[];
  ownerName: (scene: ApiProjectScenario) => string;
  onClose: () => void;
  onCreate: (seed: CaseSeed) => void;
}) {
  const [kind, setKind] = useState(initial.kind);
  const [title, setTitle] = useState('');
  const [sceneId, setSceneId] = useState(initial.scenarioId);
  const confirm = useConfirmation();
  const selected =
    kind === 'scenario'
      ? scenes.find((scene) => scene.id === sceneId)
      : undefined;
  const ready = !!title.trim() && (kind === 'single' || !!selected);
  return (
    <EditorDrawer
      open
      title="新建用例"
      width={850}
      okText="进入构建器"
      okButtonProps={{ disabled: !ready }}
      onOk={() => {
        if (ready)
          onCreate({ title: title.trim(), scenarioId: selected?.id ?? null });
      }}
      onCancel={() => {
        if (!title && kind === initial.kind && sceneId === initial.scenarioId)
          onClose();
        else
          confirm({
            title: '放弃新建用例？',
            okText: '放弃修改',
            cancelText: '继续编辑',
            onOk: onClose,
          });
      }}
    >
      <Form layout="vertical">
        <Form.Item label="用例类型" required>
          <Select
            aria-label="用例类型"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'single', label: '单接口用例' },
              { value: 'scenario', label: '场景用例' },
            ]}
          />
        </Form.Item>
        {kind === 'scenario' && (
          <Form.Item
            label="所属场景"
            required
            extra={!scenes.length ? '请先在自动化目录中创建场景。' : undefined}
          >
            <Select
              labelRender={businessOptionLabel}
              aria-label="所属场景"
              value={selected?.id}
              placeholder="选择项目场景或需求下的场景"
              showSearch
              optionFilterProp="label"
              onChange={setSceneId}
              options={scenes.map((scene) => ({
                value: scene.id,
                label: ownerName(scene),
              }))}
            />
          </Form.Item>
        )}
        <Form.Item label="用例名称" required>
          <Input
            aria-label="用例名称"
            maxLength={200}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Form.Item>
      </Form>
      <p className="caption">
        进入构建器后可继续补充请求、标签和预期结果。保存草稿后才会创建用例。
      </p>
    </EditorDrawer>
  );
}
