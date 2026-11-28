// ウェビナーの設定フォーム。新規作成（/admin/webinars/new）と編集の「配信設定」タブで同じものを使う。
// 検査は画面で行い、action でも同じ内容を確かめる（src/server/webinars/admin-views.ts の toWebinarBody）。
import { useState, type FormEvent } from 'react';
import { Button, Card, Checkbox, Fieldset, Notification, Select, TextField } from '../../index';
import { fromDatetimeLocal } from '../format';
import {
  STATUS_LABEL,
  WEEKDAYS,
  bulkDailyTimes,
  dailyOverview,
  describeSchedule,
  inferBulk,
  onceToLocal,
  timeToMinutes,
  type ScheduleRule,
  type WebinarStatus,
} from './model';

export interface WebinarFormValue {
  title: string;
  slug: string;
  status: WebinarStatus;
  videoPrefix: string;
  durationMinutes: number;
  schedule: ScheduleRule[];
  cta: { label: string; url: string; showMinutes: number } | null;
}

export interface WebinarFormInitial {
  title: string;
  slug: string;
  status: WebinarStatus;
  videoPrefix: string | null;
  durationSeconds: number;
  schedule: ScheduleRule[];
  cta: { label: string; url: string; showAtSeconds: number } | null;
}

export interface WebinarFormProps {
  initial?: WebinarFormInitial;
  /** 閲覧だけ。すべての欄を無効にし、保存ボタンを出さない */
  readOnly?: boolean;
  pending?: boolean;
  /** action の誤り */
  error?: string | null;
  submitLabel: string;
  onSubmit: (value: WebinarFormValue) => void | Promise<void>;
}

type Errors = Partial<Record<'title' | 'slug' | 'duration' | 'bulk' | 'rules' | 'ctaLabel' | 'ctaUrl' | 'ctaMinutes', string>>;

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as WebinarStatus[]).map((value) => ({ value, label: STATUS_LABEL[value] }));
const INTERVAL_OPTIONS = [30, 60, 120].map((m) => ({ value: String(m), label: `${m}分` }));
const RULE_TYPE_OPTIONS = [
  { value: 'daily', label: '毎日' },
  { value: 'weekly', label: '毎週' },
  { value: 'once', label: '単発' },
];

export function WebinarForm({ initial, readOnly, pending, error, submitLabel, onSubmit }: WebinarFormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [slug, setSlug] = useState(initial?.slug ?? '');
  const [status, setStatus] = useState<WebinarStatus>(initial?.status ?? 'draft');
  const [videoPrefix, setVideoPrefix] = useState(initial?.videoPrefix ?? '');
  const [duration, setDuration] = useState(String(initial ? Math.max(1, Math.round(initial.durationSeconds / 60)) : 120));
  const [rules, setRules] = useState<ScheduleRule[]>(initial?.schedule ?? []);
  const bulkInitial = inferBulk(initial?.schedule ?? []);
  const [bulkStart, setBulkStart] = useState(bulkInitial.start);
  const [bulkEnd, setBulkEnd] = useState(bulkInitial.end);
  const [bulkInterval, setBulkInterval] = useState(String(bulkInitial.interval));
  const [ctaOn, setCtaOn] = useState(Boolean(initial?.cta));
  const [ctaLabel, setCtaLabel] = useState(initial?.cta?.label ?? '今すぐ申し込む');
  const [ctaUrl, setCtaUrl] = useState(initial?.cta?.url ?? '');
  const [ctaMinutes, setCtaMinutes] = useState(String(initial?.cta ? Math.round(initial.cta.showAtSeconds / 60) : 90));
  const [errors, setErrors] = useState<Errors>({});

  const updateRule = (index: number, patch: Partial<ScheduleRule>) =>
    setRules((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const applyBulk = () => {
    if (timeToMinutes(bulkStart) >= timeToMinutes(bulkEnd)) {
      setErrors((e) => ({ ...e, bulk: '終了は開始より後の時刻にしてください。' }));
      return;
    }
    const generated = bulkDailyTimes(bulkStart, bulkEnd, Number(bulkInterval)).map((time): ScheduleRule => ({ type: 'daily', time }));
    setRules((prev) => [...prev.filter((r) => r.type !== 'daily'), ...generated]);
    setErrors((e) => ({ ...e, bulk: undefined, rules: undefined }));
  };

  const validate = (): Errors => {
    const next: Errors = {};
    if (!title.trim()) next.title = 'タイトルを入力してください。';
    if (!SLUG_RE.test(slug.trim())) next.slug = '半角の英小文字、数字、ハイフンで、2〜64 字にしてください。先頭はハイフンにできません。';
    const minutes = Number(duration);
    if (!Number.isFinite(minutes) || minutes < 1) next.duration = '1 分以上の数を入れてください。';
    const badRule = rules.findIndex(
      (r) =>
        (r.type === 'once' && !fromDatetimeLocal(onceToLocal(r.at))) ||
        (r.type !== 'once' && !r.time) ||
        (r.type === 'weekly' && (r.days ?? []).length === 0),
    );
    if (badRule >= 0) next.rules = `${badRule + 1} 行目の開催ルールを確かめてください。日時、時刻、曜日が足りません。`;
    if (ctaOn) {
      if (!ctaLabel.trim()) next.ctaLabel = 'ボタンの文言を入力してください。';
      if (!/^https?:\/\//.test(ctaUrl.trim())) next.ctaUrl = 'http か https で始まる URL を入力してください。';
      const m = Number(ctaMinutes);
      if (!Number.isFinite(m) || m < 0) next.ctaMinutes = '0 分以上の数を入れてください。';
    }
    return next;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly || pending) return;
    const next = validate();
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    void onSubmit({
      title: title.trim(),
      slug: slug.trim(),
      status,
      videoPrefix: videoPrefix.trim(),
      durationMinutes: Number(duration),
      schedule: rules,
      cta: ctaOn ? { label: ctaLabel.trim(), url: ctaUrl.trim(), showMinutes: Number(ctaMinutes) } : null,
    });
  };

  const daily = dailyOverview(rules);
  const summary = describeSchedule(rules);
  const otherCount = rules.filter((r) => r.type !== 'daily').length;

  return (
    <form className="lc-stack lc-wb-form" onSubmit={submit} noValidate aria-label="ウェビナーの設定">
      {error && (
        <Notification type="error" title="ウェビナーを保存できませんでした">
          <p>{error}</p>
        </Notification>
      )}
      <fieldset className="lc-wb-form__fields" disabled={readOnly}>
        <legend className="lc-visually-hidden">ウェビナーの設定の入力欄</legend>
        <Card title="基本情報" headingLevel={2}>
          <div className="lc-stack">
            <TextField label="タイトル" required value={title} onChange={(e) => setTitle(e.target.value)} error={errors.title} />
            <Select
              label="状態"
              required
              value={status}
              options={STATUS_OPTIONS}
              onChange={(e) => setStatus(e.target.value as WebinarStatus)}
              hint="公開中にすると、参加画面から見られます。"
            />
            <TextField
              label="動画の長さ（分）"
              required
              type="number"
              min={1}
              width={8}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              error={errors.duration}
              hint="動画のアップロードで公開に切り替えるときも、この長さを使います。"
            />
            <details className="lc-wb-details" open={!initial || Boolean(errors.slug)}>
              <summary>URL と動画ファイルの詳細設定</summary>
              <div className="lc-stack">
                <TextField
                  label="slug"
                  required
                  hint="参加画面の URL に使います。半角の英小文字、数字、ハイフンだけです。"
                  value={slug}
                  placeholder="my-seminar"
                  onChange={(e) => setSlug(e.target.value)}
                  error={errors.slug}
                />
                <TextField
                  label="動画の R2 プレフィックス"
                  hint="動画のアップロードで自動で入ります。手で直すときだけ書き換えます。"
                  value={videoPrefix}
                  onChange={(e) => setVideoPrefix(e.target.value)}
                />
              </div>
            </details>
          </div>
        </Card>

        <Card title="開催スケジュール" headingLevel={2}>
          <div className="lc-stack">
            <p>時刻は日本時間です。参加画面には直近の候補だけを出します。現在 {rules.length} 枠です。</p>
            {summary.length > 0 ? (
              <ul className="lc-wb-summary" aria-label="開催スケジュールの要約">
                {summary.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            ) : (
              <Notification type="warning" title="開催枠が未設定です" announce="none">
                <p>枠を追加するまで、参加画面に開催日時が出ません。</p>
              </Notification>
            )}
            {daily && otherCount > 0 && <p>毎日の枠のほかに、個別の枠が {otherCount} 件あります。</p>}

            <Fieldset label="毎日の枠をまとめて作成" hint="すでにある毎日の枠は、この設定で置き換えます。保存するまで反映されません。" error={errors.bulk}>
              <div className="lc-cluster lc-wb-bulk">
                <TextField label="開始" type="time" width={8} value={bulkStart} onChange={(e) => setBulkStart(e.target.value)} />
                <TextField label="終了" type="time" width={8} value={bulkEnd} onChange={(e) => setBulkEnd(e.target.value)} />
                <Select label="間隔" value={bulkInterval} options={INTERVAL_OPTIONS} onChange={(e) => setBulkInterval(e.target.value)} />
                <Button type="button" variant="secondary" onClick={applyBulk}>
                  毎日の枠を置き換える
                </Button>
              </div>
            </Fieldset>

            <details className="lc-wb-details">
              <summary>個別の枠を編集する（{rules.length} 枠）</summary>
              <div className="lc-stack">
                {errors.rules && <p className="lc-field__error">{errors.rules}</p>}
                {rules.length === 0 && <p>開催ルールがありません。</p>}
                <ol className="lc-wb-rules" aria-label="開催ルールの一覧">
                  {rules.map((rule, i) => (
                    <li key={i} className="lc-wb-rule">
                      <Select
                        label={`${i + 1} 行目の種別`}
                        value={rule.type}
                        options={RULE_TYPE_OPTIONS}
                        onChange={(e) => {
                          const type = e.target.value as ScheduleRule['type'];
                          updateRule(
                            i,
                            type === 'once'
                              ? { type, time: undefined, days: undefined, at: rule.at ?? '' }
                              : { type, time: rule.time ?? '20:00', days: type === 'weekly' ? (rule.days ?? []) : undefined, at: undefined },
                          );
                        }}
                      />
                      {rule.type === 'weekly' && (
                        <Fieldset label={`${i + 1} 行目の曜日`} inline>
                          {WEEKDAYS.map((name, d) => (
                            <Checkbox
                              key={d}
                              label={name}
                              checked={rule.days?.includes(d) ?? false}
                              onChange={(e) =>
                                updateRule(i, {
                                  days: e.target.checked ? [...(rule.days ?? []), d] : (rule.days ?? []).filter((x) => x !== d),
                                })
                              }
                            />
                          ))}
                        </Fieldset>
                      )}
                      {rule.type === 'once' ? (
                        <TextField
                          label={`${i + 1} 行目の開催日時`}
                          type="datetime-local"
                          value={onceToLocal(rule.at)}
                          onChange={(e) => updateRule(i, { at: fromDatetimeLocal(e.target.value) ?? '' })}
                        />
                      ) : (
                        <TextField
                          label={`${i + 1} 行目の開催時刻`}
                          type="time"
                          width={8}
                          value={rule.time ?? ''}
                          onChange={(e) => updateRule(i, { time: e.target.value })}
                        />
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="tertiary"
                        icon="trash"
                        aria-label={`${i + 1} 行目の開催ルールを削除`}
                        onClick={() => setRules((prev) => prev.filter((_, j) => j !== i))}
                      >
                        削除
                      </Button>
                    </li>
                  ))}
                </ol>
                <div>
                  <Button type="button" size="sm" variant="secondary" icon="plus" onClick={() => setRules((prev) => [...prev, { type: 'daily', time: '20:00' }])}>
                    ルールを追加
                  </Button>
                </div>
              </div>
            </details>
          </div>
        </Card>

        <Card title="従来の CTA ボタン" headingLevel={2}>
          <div className="lc-stack">
            <p>動画の途中に出すボタンです。時間ごとのカードやフォームは、編集画面の「CTA・フォーム」タブで設定します。</p>
            <Checkbox label="CTA ボタンを表示する" checked={ctaOn} onChange={(e) => setCtaOn(e.target.checked)} />
            {ctaOn && (
              <>
                <TextField label="ボタンの文言" required value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} error={errors.ctaLabel} />
                <TextField
                  label="決済ページの URL"
                  required
                  type="url"
                  placeholder="https://example.com/pay"
                  value={ctaUrl}
                  onChange={(e) => setCtaUrl(e.target.value)}
                  error={errors.ctaUrl}
                />
                <TextField
                  label="表示を始める時間（開始から何分後）"
                  type="number"
                  min={0}
                  width={8}
                  value={ctaMinutes}
                  onChange={(e) => setCtaMinutes(e.target.value)}
                  error={errors.ctaMinutes}
                />
              </>
            )}
          </div>
        </Card>
      </fieldset>

      {readOnly ? (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>ウェビナーの設定を変えられるのは、オーナーと管理者だけです。</p>
        </Notification>
      ) : (
        <div className="lc-delivery-actions">
          <Button type="submit" loading={pending}>
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}
