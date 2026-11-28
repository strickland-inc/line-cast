import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Button } from './Button';
import { cx } from './cx';
import { Icon } from './Icon';

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[hidden]') && !el.hasAttribute('inert'),
  );
}

export interface DialogProps {
  open: boolean;
  /** Called on Esc, on the close button and from your own cancel buttons. */
  onClose: () => void;
  /** Heading of the dialog; becomes its accessible name. */
  title: ReactNode;
  /** One-line explanation, linked with `aria-describedby`. */
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons at the bottom (primary action last). */
  actions?: ReactNode;
  /** Element to focus when the dialog opens. Defaults to the first field or button. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  size?: 'sm' | 'md' | 'lg';
  /** `alertdialog` for confirmations that interrupt the user. */
  role?: 'dialog' | 'alertdialog';
  /** Hide the 「閉じる」 button in the header (keep Esc and a cancel button). */
  hideCloseButton?: boolean;
  className?: string;
}

/**
 * Modal dialog on the native `<dialog>` element.
 * - `showModal()` makes the rest of the page inert; Tab and Shift+Tab also
 *   wrap inside the dialog, so focus never leaves it.
 * - Esc calls `onClose`.
 * - Focus returns to the element that was focused before it opened.
 * - Named by its heading (`aria-labelledby`).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  actions,
  initialFocusRef,
  size = 'md',
  role = 'dialog',
  hideCloseButton,
  className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const baseId = `d${useId()}`;
  const titleId = `${baseId}-title`;
  const descId = description ? `${baseId}-desc` : undefined;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnFocus.current = document.activeElement as HTMLElement | null;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      const target =
        initialFocusRef?.current ??
        dialog.querySelector<HTMLElement>('[data-autofocus]') ??
        focusables(dialog.querySelector('.lc-dialog__body') ?? dialog)[0] ??
        focusables(dialog)[0];
      target?.focus();
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      const back = returnFocus.current;
      returnFocus.current = null;
      if (back && back.isConnected) back.focus();
    }
  }, [open, initialFocusRef]);

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !ref.current) return;
    const items = focusables(ref.current);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !ref.current.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !ref.current.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <dialog
      ref={ref}
      className={cx('lc-dialog', `lc-dialog--${size}`, className)}
      role={role === 'alertdialog' ? 'alertdialog' : undefined}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="lc-dialog__panel">
        <div className="lc-dialog__header">
          <h2 className="lc-dialog__title" id={titleId}>
            {title}
          </h2>
          {!hideCloseButton && (
            <button type="button" className="lc-dialog__close" onClick={onClose}>
              <Icon name="close" size={24} />
              閉じる
            </button>
          )}
        </div>
        <div className="lc-dialog__body">
          {description && (
            <p className="lc-dialog__description" id={descId}>
              {description}
            </p>
          )}
          {children}
        </div>
        {actions && <div className="lc-dialog__actions">{actions}</div>}
      </div>
    </dialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  /** What will happen, in plain words (e.g. 「この操作は取り消せません。」). */
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** Red confirm button for deletions and other destructive actions. */
  danger?: boolean;
  /** The confirm action is running: shows a spinner on the confirm button. */
  pending?: boolean;
}

/**
 * Confirmation (`role="alertdialog"`). Focus starts on the cancel button so
 * pressing Enter by habit does not run a destructive action.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'キャンセル',
  onConfirm,
  onCancel,
  danger,
  pending,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      role="alertdialog"
      size="sm"
      hideCloseButton
      initialFocusRef={cancelRef}
      actions={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={pending}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="lc-dialog__message">{children}</div>
    </Dialog>
  );
}
