import { publicLink } from './business-numbers';
import { useContext } from 'react';
import { workbenchTools, NightBrand } from './night-navigation';
import { AppIcon } from './app-icon';
import { Button, Tooltip } from 'antd';
import './standalone-workbench-header.css';

type BackAction =
  | { backHref: string; onBack?: never; backDisabled?: never }
  | { backHref?: never; onBack: () => void; backDisabled?: boolean };

export function StandaloneWorkbenchHeader(
  props: BackAction & {
    title: string;
    projectName: string;
    objectLabel?: string;
    backLabel: string;
  },
) {
  const tools = useContext(workbenchTools);
  const returnAction =
    props.backHref !== undefined
      ? { href: publicLink(props.backHref) }
      : { onClick: props.onBack, disabled: props.backDisabled ?? false };

  return (
    <header className="standalone-workbench-header">
      <div className="standalone-workbench-header-left">
        <NightBrand />
        <i aria-hidden="true" />
        <Button
          type="text"
          icon={<AppIcon name="back" />}
          aria-label={'返回' + props.backLabel}
          {...returnAction}
        >
          {props.backLabel}
        </Button>
        <h1>{props.title}</h1>
      </div>
      <div className="standalone-workbench-project">
        <span title={props.projectName}>{props.projectName}</span>
        {props.objectLabel && (
          <>
            <AppIcon name="next" />
            <Tooltip title={props.objectLabel} trigger={['hover', 'focus']}>
              <strong tabIndex={0}>{props.objectLabel}</strong>
            </Tooltip>
          </>
        )}
      </div>
      {tools}
    </header>
  );
}
