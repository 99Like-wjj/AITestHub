import type { ReactNode } from 'react';
import './inline-notice.css';

export function InlineNotice({
  title,
  description,
  action,
  className,
  tone,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  tone?: 'info' | 'warning';
}) {
  return (
    <div
      className={[
        'inline-notice',
        tone === 'warning' && 'inline-notice-warning',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      role={tone === 'warning' ? 'alert' : undefined}
    >
      <div className="inline-notice-content">
        <span>{title}</span>
        {description && <div className="caption">{description}</div>}
      </div>
      {action}
    </div>
  );
}
