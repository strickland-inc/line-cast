// `?page=form&id=<formId>`。LINE のアンケートと応募のフォーム。
// 友だちの関門（FriendGate）の外で描く。友だちでなくても開き、回答の送信はサーバーが本人を確かめる。
//   GET  /api/forms/:id               公開形。Bearer を付ける（staff の認証に失敗しても通る）
//   POST /api/liff/link               投げっぱなし。友だちの metadata に回答が入るよう users と結ぶ
//   POST /api/forms/:id/opened        投げっぱなし
//   POST /api/forms/:id/partial       2 ページのフォームの 1 ページ目を保存する
//   POST /api/forms/:id/submit        {data, trackedLinkId?}。201。外部 webhook の不合格も 201 で webhookPassed:false
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import '../../../styles/pages/liff/form.css';
import { Button, Icon, Notification, VisuallyHidden } from '../../index';
import { apiCall, bearer, getSavedUuid, LiffApiError, linkUser, requestJson } from '../api';
import type { LiffProfile, LiffSdk } from '../sdk';
import type { LiffSession } from '../session';
import { LiffErrorView, LiffLoadingView, LiffMain, ProfileLine } from '../views';
import { closeFormWindow } from './close';
import { Consultation } from './Consultation';
import { FieldInput } from './FieldInput';
import {
  collectData,
  collectPartial,
  emptyValues,
  normalizeXUsername,
  resolveGateId,
  resolveXHarnessBaseUrl,
  splitLines,
  submitErrorMessage,
  validateRequired,
  webhookSuccessMessage,
  X_USERNAME_FIELD,
  type FormDef,
  type FormField,
  type FormValues,
} from './logic';
import { useReplierPool, XUsernameField } from './XGate';

export interface FormPageProps {
  session: LiffSession;
  formId: string | null;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; title: string; message: string; retry: boolean }
  | { kind: 'ready'; form: FormDef; profile: LiffProfile };

const LOAD_FAILED = 'フォームの読み込みに失敗しました';

function authHeaders(liff: LiffSdk): Record<string, string> {
  const idToken = liff.getIDToken();
  return idToken ? bearer(idToken) : {};
}

export default function FormPage({ session, formId }: FormPageProps) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  useEffect(() => {
    if (!formId) {
      setState({ kind: 'error', title: 'フォームを開けません', message: 'フォームIDが指定されていません。案内のリンクから開き直してください。', retry: false });
      return;
    }
    let active = true;
    setState({ kind: 'loading' });
    const { liff } = session;
    (async () => {
      const path = `/api/forms/${encodeURIComponent(formId)}`;
      const [profile, res] = await Promise.all([liff.getProfile(), apiCall(path, { headers: authHeaders(liff) })]);
      // 友だちと users を結ぶ（フォームの回答が友だちの metadata に入るように）。結果は待たない
      const idToken = liff.getIDToken();
      if (idToken) void linkUser({ idToken, displayName: profile.displayName, existingUuid: getSavedUuid() });
      if (!active) return;
      if (!res.ok) {
        setState({
          kind: 'error',
          title: 'フォームを開けません',
          message: res.status === 404 ? 'フォームが見つかりません' : LOAD_FAILED,
          retry: res.status !== 404,
        });
        return;
      }
      const json = (await res.json().catch(() => null)) as { success?: boolean; data?: FormDef } | null;
      if (!active) return;
      if (!json?.success || !json.data) {
        setState({ kind: 'error', title: 'フォームを開けません', message: LOAD_FAILED, retry: true });
        return;
      }
      if (!json.data.isActive) {
        setState({ kind: 'error', title: '受付停止中', message: 'このフォームは現在受付を停止しています', retry: false });
        return;
      }
      setState({ kind: 'ready', form: json.data, profile });
      apiCall(`/api/forms/${encodeURIComponent(json.data.id)}/opened`, { method: 'POST', headers: authHeaders(liff), body: JSON.stringify({}) }).catch(() => {});
    })().catch(() => {
      if (active) setState({ kind: 'error', title: 'フォームを開けません', message: `${LOAD_FAILED}。通信の状態を確かめて、もう一度お試しください。`, retry: true });
    });
    return () => {
      active = false;
    };
  }, [session, formId, attempt]);

  if (state.kind === 'loading') return <LiffLoadingView />;
  if (state.kind === 'error') {
    return (
      <LiffErrorView
        title={state.title}
        message={state.message}
        action={
          state.retry ? (
            <Button variant="secondary" size="lg" fullWidth icon="refresh" onClick={() => setAttempt((n) => n + 1)}>
              もう一度読み込む
            </Button>
          ) : undefined
        }
      />
    );
  }
  return <FormView session={session} form={state.form} profile={state.profile} />;
}

type Done = { kind: 'success' } | { kind: 'webhook'; message: string } | { kind: 'consultation'; slug: string };

interface FormViewProps {
  session: LiffSession;
  form: FormDef;
  profile: LiffProfile;
}

function FormView({ session, form, profile }: FormViewProps) {
  const { liff, params } = session;
  const xField = form.fields.find((f) => f.name === X_USERNAME_FIELD);
  // 2 ページ: 1 ページ目がアンケート、2 ページ目が X のユーザー名（ゲートの確認）
  const twoPage = Boolean(xField) && form.hasSubmitWebhook;
  const surveyFields = form.fields.filter((f) => f.name !== X_USERNAME_FIELD);
  const target = {
    base: xField ? resolveXHarnessBaseUrl(params.get('xh'), form.webhookOrigin) : null,
    gateId: resolveGateId(params.get('gate'), form.webhookGateId),
  };
  // ゲートが分かるときだけ、送信の前に X のユーザー名の確認を求める。ゲートの無い webhook はサーバーの判定に任せる
  const gateActive = form.hasSubmitWebhook && Boolean(target.base && target.gateId);
  const refTrackedLinkId = params.get('ref');
  const { pool, ready: poolReady } = useReplierPool(target);

  const [values, setValues] = useState<FormValues>(() => emptyValues(form.fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<'survey' | 'x'>('survey');
  const [verified, setVerified] = useState('');
  const [busy, setBusy] = useState<'next' | 'judging' | 'submitting' | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const xHeadingRef = useRef<HTMLHeadingElement>(null);

  // 誤りのある最初の欄へフォーカスを移す（画面の外の誤りを見落とさないように）
  useEffect(() => {
    if (focusTick === 0) return;
    const first = rootRef.current?.querySelector<HTMLElement>('.lc-field--invalid input, .lc-field--invalid select, .lc-field--invalid textarea');
    first?.focus();
  }, [focusTick]);

  useEffect(() => {
    if (stage === 'x') {
      window.scrollTo(0, 0);
      xHeadingRef.current?.focus();
    }
  }, [stage]);

  const setValue = (name: string, value: string | string[]) => {
    setValues((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => {
      if (!(name in prev)) return prev;
      const { [name]: _removed, ...rest } = prev;
      return rest;
    });
  };

  const showErrors = (found: Record<string, string>) => {
    setErrors(found);
    setFocusTick((n) => n + 1);
  };

  const next = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setSubmitError(null);
    const found = validateRequired(surveyFields, values);
    if (Object.keys(found).length > 0) return showErrors(found);
    setErrors({});
    setBusy('next');
    // 保存できなくても先へ進める
    await apiCall(`/api/forms/${encodeURIComponent(form.id)}/partial`, {
      method: 'POST',
      headers: authHeaders(liff),
      body: JSON.stringify({ data: collectPartial(surveyFields, values) }),
    }).catch(() => {});
    setBusy(null);
    setStage('x');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setSubmitError(null);
    const found = validateRequired(form.fields, values);
    if (Object.keys(found).length > 0) return showErrors(found);
    if (gateActive) {
      const typed = values[X_USERNAME_FIELD];
      const username = normalizeXUsername(typeof typed === 'string' ? typed : '');
      const message = !username ? 'X IDを入力してください' : username !== verified ? 'X IDを入力後、入力欄の外をタップして確認してください' : null;
      if (message) {
        if (xField) return showErrors({ [X_USERNAME_FIELD]: message });
        setSubmitError(message);
        return;
      }
    }
    setErrors({});
    setBusy(gateActive ? 'judging' : 'submitting');
    try {
      const body: { data: Record<string, unknown>; trackedLinkId?: string } = { data: collectData(form.fields, values) };
      if (refTrackedLinkId) body.trackedLinkId = refTrackedLinkId;
      const result = await requestJson<{ webhookPassed?: boolean } | null>(`/api/forms/${encodeURIComponent(form.id)}/submit`, {
        method: 'POST',
        headers: authHeaders(liff),
        body: JSON.stringify(body),
      });
      if (form.hasSubmitWebhook) {
        // サーバーが外部 webhook でもう一度判定した結果。不合格は 201 で返る
        if (result?.webhookPassed === false) {
          setSubmitError(form.onSubmitWebhookFailMessage || '条件を満たしていません');
          return;
        }
        setDone({ kind: 'webhook', message: webhookSuccessMessage(form.onSubmitMessageContent) });
      } else if (form.consultationWebinarSlug) {
        setDone({ kind: 'consultation', slug: form.consultationWebinarSlug });
      } else {
        setDone({ kind: 'success' });
      }
    } catch (err) {
      setSubmitError(
        err instanceof LiffApiError ? submitErrorMessage(err.status, err.message) : '送信に失敗しました。通信の状態を確かめて、もう一度お試しください。',
      );
    } finally {
      setBusy(null);
    }
  };

  if (done?.kind === 'success') return <SuccessView liff={liff} />;
  if (done?.kind === 'webhook') return <WebhookSuccessView liff={liff} message={done.message} />;
  if (done?.kind === 'consultation') return <Consultation session={session} slug={done.slug} />;

  const renderField = (field: FormField): ReactNode => {
    const value = values[field.name];
    if (field.name !== X_USERNAME_FIELD) {
      return <FieldInput key={field.name} field={field} value={value} error={errors[field.name]} onChange={(v) => setValue(field.name, v)} />;
    }
    return (
      <XUsernameField
        key={field.name}
        label={field.label}
        required={field.required}
        placeholder={field.placeholder}
        value={typeof value === 'string' ? value : ''}
        onChange={(v) => setValue(field.name, v)}
        error={errors[field.name]}
        target={target}
        pool={pool}
        poolReady={poolReady}
        waitForPool={twoPage && stage === 'x'}
        verified={verified}
        onVerified={setVerified}
      />
    );
  };

  const errorCount = Object.keys(errors).length;
  const errorSummary = errorCount > 0 && (
    <Notification type="error" headingLevel={3} title="入力内容を確認してください">
      確認が必要な項目が {errorCount} 件あります。
    </Notification>
  );
  const submitErrorNotice = submitError && (
    <Notification type="error" headingLevel={3} title="送信できませんでした">
      {submitError}
    </Notification>
  );
  const submitLabel = busy === 'judging' ? '判定中' : '送信中';

  return (
    <LiffMain>
      <div ref={rootRef} className="lc-form">
        <header className="lc-form__header">
          <h1>{lines(form.name)}</h1>
          {form.description && !form.hasSubmitWebhook && <p className="lc-form__description">{lines(form.description)}</p>}
          {profile.pictureUrl && <ProfileLine profile={profile} />}
        </header>

        {twoPage ? (
          <>
            <form className="lc-form__body" noValidate hidden={stage !== 'survey'} onSubmit={next}>
              <VisuallyHidden as="h2">アンケートの入力</VisuallyHidden>
              {surveyFields.map(renderField)}
              {errorSummary}
              <Button type="submit" size="lg" fullWidth iconEnd="chevron-right" loading={busy === 'next'} loadingText="保存中">
                次へ
              </Button>
            </form>
            <form className="lc-form__body" noValidate hidden={stage !== 'x'} onSubmit={submit}>
              <h2 className="lc-form__step" ref={xHeadingRef} tabIndex={-1}>
                X-Link で受け取り
              </h2>
              {xField && renderField(xField)}
              {errorSummary}
              {submitErrorNotice}
              <Button type="submit" size="lg" fullWidth loading={busy !== null} loadingText={submitLabel}>
                X Harness を受け取る
              </Button>
              <Button type="button" variant="tertiary" size="lg" fullWidth icon="chevron-left" disabled={busy !== null} onClick={() => setStage('survey')}>
                アンケートに戻る
              </Button>
            </form>
          </>
        ) : (
          <form className="lc-form__body" noValidate onSubmit={submit}>
            <VisuallyHidden as="h2">回答の入力</VisuallyHidden>
            {form.fields.length === 0 && <p className="lc-liff-empty">入力する項目はありません。そのまま送信できます。</p>}
            {form.fields.map(renderField)}
            {errorSummary}
            {submitErrorNotice}
            <Button type="submit" size="lg" fullWidth loading={busy !== null} loadingText={submitLabel}>
              送信する
            </Button>
          </form>
        )}
      </div>
    </LiffMain>
  );
}

/** 改行（実際の改行と、文字としての `\n`）を <br> にする */
function lines(text: string): ReactNode {
  return splitLines(text).map((line, i) => (i === 0 ? line : [<br key={i} />, line]));
}

function SuccessView({ liff }: { liff: LiffSdk }) {
  const inClient = liff.isInClient();
  useEffect(() => {
    if (!inClient) return;
    // LINE アプリの中は 3 秒後に閉じる
    const timer = setTimeout(() => {
      try {
        liff.closeWindow();
      } catch {
        // 閉じられなければ、ボタンで閉じてもらう
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [liff, inClient]);
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center" role="status">
        <Icon name="success" size={48} className="lc-liff-card__icon lc-liff-card__icon--success" />
        <h1 className="lc-liff-card__title">送信完了</h1>
        <p className="lc-liff-card__text">ご回答ありがとうございました。</p>
        {inClient && <p className="lc-liff-card__note">この画面は 3 秒後に自動で閉じます。</p>}
        <div className="lc-liff-card__actions">
          <Button variant="secondary" size="lg" fullWidth onClick={() => closeFormWindow(liff)}>
            閉じる
          </Button>
        </div>
      </div>
    </LiffMain>
  );
}

function WebhookSuccessView({ liff, message }: { liff: LiffSdk; message: string }) {
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center" role="status">
        <Icon name="success" size={48} className="lc-liff-card__icon lc-liff-card__icon--success" />
        <h1 className="lc-liff-card__title">条件を達成しました</h1>
        <div className="lc-liff-card__text">
          {message.split('\n').map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
        <div className="lc-liff-card__actions">
          <Button variant="secondary" size="lg" fullWidth onClick={() => closeFormWindow(liff)}>
            閉じる
          </Button>
        </div>
      </div>
    </LiffMain>
  );
}
