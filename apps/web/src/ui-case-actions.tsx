import { Button, Dropdown } from 'antd';
import { EllipsisOutlined } from '@ant-design/icons';

export type SceneAction = 'edit' | 'add' | 'generate' | 'remove';

export function SceneActionMenu({
  title,
  onAction,
  tester,
  disabled = false,
}: {
  title: string;
  onAction: (choice: SceneAction) => void;
  tester: boolean;
  disabled?: boolean;
}) {
  return (
    <Dropdown
      classNames={{ root: 'compact-action-menu' }}
      trigger={['click']}
      disabled={disabled}
      menu={{
        items: [
          { key: 'edit', label: '改名及编辑场景' },
          { key: 'add', label: '手动新增用例' },
          { key: 'generate', label: '在对话中整理用例要求' },
          ...(tester
            ? [{ key: 'remove', label: '删除场景', danger: true }]
            : []),
        ],
        onClick: ({ key, domEvent }) => {
          domEvent.stopPropagation();
          if (
            key === 'edit' ||
            key === 'add' ||
            key === 'generate' ||
            (tester && key === 'remove')
          )
            onAction(key);
        },
      }}
    >
      <Button
        type="text"
        size="small"
        disabled={disabled}
        icon={<EllipsisOutlined />}
        aria-label={'场景操作 · ' + title}
        title="场景操作"
      />
    </Dropdown>
  );
}

export function ModuleActionMenu({
  title,
  onGroup,
  onAdd,
  disabled = false,
}: {
  title: string;
  onGroup: () => void;
  onAdd?: () => void;
  disabled?: boolean;
}) {
  return (
    <Dropdown
      classNames={{ root: 'compact-action-menu' }}
      trigger={['click']}
      disabled={disabled}
      menu={{
        items: [
          { key: 'group', label: '调整模块分组' },
          ...(onAdd ? [{ key: 'add', label: '新增场景' }] : []),
        ],
        onClick: ({ key, domEvent }) => {
          domEvent.stopPropagation();
          if (key === 'group') onGroup();
          else if (key === 'add') onAdd?.();
        },
      }}
    >
      <Button
        type="text"
        size="small"
        icon={<EllipsisOutlined />}
        disabled={disabled}
        aria-label={'模块操作 · ' + title}
        title="模块操作"
      />
    </Dropdown>
  );
}
