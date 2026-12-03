import { Alert, Modal } from 'antd';
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { describeError } from './api';
import { uiLayers } from './ui-layers';

type Confirmation = {
  title: ReactNode;
  content?: ReactNode;
  okText: ReactNode;
  cancelText?: ReactNode;
  danger?: boolean;
  onOk: () => unknown;
  afterClose?: () => void;
  zIndex?: number;
};

type ShowConfirmation = (options: Confirmation) => boolean;
const ConfirmationContext = createContext<ShowConfirmation | null>(null);

export function useConfirmation() {
  const show = useContext(ConfirmationContext);
  if (!show) throw new Error('ConfirmationProvider is missing.');
  return show;
}

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const active = useRef<Confirmation | undefined>(undefined);
  const busy = useRef(false);
  const [options, setOptions] = useState<Confirmation>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const show = useCallback<ShowConfirmation>((next) => {
    if (active.current) return false;
    active.current = next;
    setOptions(next);
    setError(undefined);
    setOpen(true);
    return true;
  }, []);

  async function confirm() {
    const current = active.current;
    if (!open || !current || busy.current) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      await current.onOk();
      setOpen(false);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <ConfirmationContext.Provider value={show}>
      {children}
      <Modal
        open={open}
        title={options?.title}
        width={440}
        zIndex={options?.zIndex ?? uiLayers.confirmation}
        destroyOnHidden
        styles={{
          body: options?.content || error ? {} : { display: 'none' },
        }}
        closable={!pending}
        keyboard={!pending}
        mask={{ closable: false }}
        confirmLoading={pending}
        cancelButtonProps={{ disabled: pending, autoFocus: true }}
        okButtonProps={{ danger: options?.danger ?? false }}
        okText={options?.okText}
        cancelText={options?.cancelText ?? '取消'}
        onOk={() => void confirm()}
        onCancel={() => {
          if (!busy.current) setOpen(false);
        }}
        afterClose={() => {
          const closed = active.current;
          active.current = undefined;
          setOptions(undefined);
          closed?.afterClose?.();
        }}
      >
        {options?.content}
        {error && <Alert type="error" title={error} showIcon />}
      </Modal>
    </ConfirmationContext.Provider>
  );
}
