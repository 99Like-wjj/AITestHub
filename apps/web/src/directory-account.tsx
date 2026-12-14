import { Tag, Tooltip } from 'antd';
import './directory-account.css';

export function DirectoryAccount({
  name,
  account,
}: {
  name: string;
  account: string;
}) {
  return (
    <div className="directory-account">
      <span aria-hidden>{Array.from(name.trim())[0] ?? '·'}</span>
      <div>
        <Tooltip title={name} trigger={['hover', 'focus']}>
          <strong tabIndex={0}>{name}</strong>
        </Tooltip>
        <Tooltip title={account} trigger={['hover', 'focus']}>
          <small tabIndex={0}>{account}</small>
        </Tooltip>
      </div>
    </div>
  );
}

export function DirectoryAccountStatus({
  active,
  removed = false,
}: {
  active: boolean;
  removed?: boolean;
}) {
  if (removed) return <Tag>已移除</Tag>;
  return active ? (
    <Tag className="directory-account-active">有效</Tag>
  ) : (
    <Tag color="warning">已停用</Tag>
  );
}
