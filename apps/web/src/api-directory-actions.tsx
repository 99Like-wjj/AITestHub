import { EllipsisOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Dropdown } from 'antd';

export type ApiNodeAction = {
  label: string;
  run: () => void;
  danger?: boolean;
  disabled?: boolean;
};

/** Keep explorer row navigation separate from actions on that exact node. */
export function ApiDirectoryActions({
  title,
  create,
  menu,
}: {
  title: string;
  create?: ApiNodeAction | undefined;
  menu: ApiNodeAction[];
}) {
  return (
    <span className="api-tree-commands">
      {create && (
        <Button
          size="small"
          type="text"
          disabled={!!create.disabled}
          aria-label={create.label + ' · ' + title}
          title={create.label}
          onClick={create.run}
          icon={<PlusOutlined />}
        />
      )}
      {menu.length > 0 && (
        <Dropdown
          trigger={['click']}
          menu={{
            items: menu.map(({ label, danger, disabled }, index) => ({
              label,
              key: String(index),
              danger: !!danger,
              disabled: !!disabled,
            })),
            onClick: ({ key }) => menu[Number(key)]?.run(),
          }}
        >
          <Button
            size="small"
            type="text"
            aria-label={'更多操作 · ' + title}
            title="更多操作"
            icon={<EllipsisOutlined />}
          />
        </Dropdown>
      )}
    </span>
  );
}
