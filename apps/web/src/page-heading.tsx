import type { ReactNode } from 'react';

export function PageHeading({
  eyebrow,
  title,
  description,
  actions,
  primaryLayout = false,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  primaryLayout?: boolean;
}) {
  return (
    <header
      className={
        primaryLayout
          ? 'heading page-heading page-heading-primary'
          : 'heading page-heading'
      }
    >
      <div className="grow">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="row wrap page-actions">{actions}</div>}
    </header>
  );
}
