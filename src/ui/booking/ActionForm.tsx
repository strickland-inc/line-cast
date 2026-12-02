import type { FormHTMLAttributes, ReactNode } from 'react';
import { Notification } from '../feedback';
import { actionErrorText } from './page-action';

type Method = 'post' | 'put' | 'patch' | 'delete';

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
  renderError?: (error: unknown) => ReactNode;
  children: ReactNode;
}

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
