import { Button } from 'antd';
import { AppIcon } from './app-icon';

export function AppearanceToggle({
  dark,
  pending,
  onToggle,
}: {
  dark: boolean;
  pending: boolean;
  onToggle: () => void;
}) {
  return (
    <Button
      type="text"
      className="iconbtn"
      aria-label="全平台外观"
      title={dark ? '切换到浅色' : '切换到深色'}
      icon={<AppIcon name={dark ? 'sun' : 'moon'} />}
      disabled={pending}
      onClick={onToggle}
    />
  );
}
