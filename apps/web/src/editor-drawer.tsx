import { Button, Drawer, type ButtonProps, type DrawerProps } from 'antd';
import type { ReactNode } from 'react';
import { uiLayers } from './ui-layers';

type EditorDrawerProps = Pick<
  DrawerProps,
  | 'open'
  | 'title'
  | 'children'
  | 'extra'
  | 'zIndex'
  | 'destroyOnHidden'
  | 'mask'
  | 'forceRender'
  | 'keyboard'
  | 'closable'
  | 'className'
  | 'rootClassName'
  | 'afterOpenChange'
  | 'focusable'
  | 'styles'
  | 'getContainer'
> & {
  width?: number | string;
  maskClosable?: boolean;
  onCancel: () => void;
  onOk?: () => void;
  confirmLoading?: boolean;
  okText?: ReactNode;
  cancelText?: ReactNode;
  okButtonProps?: ButtonProps;
  cancelButtonProps?: ButtonProps;
  footer?: ReactNode;
  afterClose?: () => void;
};

/** Controlled side editor. Callers own validation, discard, and mutation state. */
export function EditorDrawer({
  width = 620,
  onCancel,
  onOk,
  confirmLoading = false,
  okText = '保存',
  cancelText = '取消',
  okButtonProps,
  cancelButtonProps,
  footer,
  afterClose,
  afterOpenChange,
  maskClosable,
  mask,
  children,
  zIndex = uiLayers.dialog,
  ...rest
}: EditorDrawerProps) {
  return (
    <Drawer
      {...rest}
      size={width}
      zIndex={zIndex}
      classNames={{ section: 'night-editor' }}
      push={false}
      closable={rest.closable ?? !confirmLoading}
      keyboard={rest.keyboard ?? !confirmLoading}
      mask={mask ?? { closable: maskClosable ?? !confirmLoading }}
      onClose={() => {
        if (!confirmLoading) onCancel();
      }}
      afterOpenChange={(open) => {
        afterOpenChange?.(open);
        if (!open) afterClose?.();
      }}
      footer={
        footer === undefined ? (
          <>
            <Button
              disabled={confirmLoading}
              onClick={onCancel}
              {...cancelButtonProps}
            >
              {cancelText}
            </Button>
            <Button
              type="primary"
              loading={confirmLoading}
              onClick={onOk}
              {...okButtonProps}
            >
              {okText}
            </Button>
          </>
        ) : (
          footer
        )
      }
    >
      {children}
    </Drawer>
  );
}
