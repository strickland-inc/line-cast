import type { FormHTMLAttributes, ReactNode } from 'react';
import { Notification } from '../feedback';
import { actionErrorText } from './page-action';

type Method = 'post' | 'put' | 'patch' | 'delete';

/** The parts of a `useForm()` result this form needs. */
export interface ActionFormModel {
  errors: Record<string, unknown>;
  error: unknown;
  pending: boolean;
  post: (data: FormData) => void;
  put?: (data: FormData) => void;
  patch?: (data: FormData) => void;
  delete?: (data: FormData) => void;
}

export interface ActionFormProps extends Omit<FormHTMLAttributes<HTMLFormElement>, 'action' | 'onSubmit' | 'method'> {
  form: ActionFormModel;
  method?: Method;
  /** Renders an action error (`form.error`). Defaults to a banner with the error text. */
  renderError?: (error: unknown) => ReactNode;
  children: ReactNode;
}

/**
 * Void's `<Form>` with a DADS error summary. Void's own `<Form>` prints field
 * errors as one run-on sentence above the form; here they become a list in a
 * banner, while each field also shows its own message (FormField `error`).
 * The summary sits in a live region that exists before the first submit, so
 * screen readers announce new errors.
 */
export function ActionForm({ form, method = 'post', renderError, children, ...props }: ActionFormProps) {
  const fieldErrors = Object.values(form.errors ?? {}).filter((e): e is string => typeof e === 'string' && e !== '');
  const submit = form[method] ?? form.post;
  return (
    <form
      {...props}
      action={submit}
      aria-busy={form.pending || undefined}
      onSubmit={(event) => {
        if (form.pending) event.preventDefault();
      }}
    >
      <div role="alert" className="lc-action-form__alert">
        {form.error ? (
          renderError ? (
            renderError(form.error)
          ) : (
            <Notification type="error" announce="none" title="保存できませんでした" headingLevel={3}>
              <p>{actionErrorText(form.error)}</p>
            </Notification>
          )
        ) : fieldErrors.length > 0 ? (
          <Notification type="error" announce="none" title="入力内容を確認してください" headingLevel={3}>
            <ul>
              {fieldErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </Notification>
        ) : null}
      </div>
      {children}
    </form>
  );
}
