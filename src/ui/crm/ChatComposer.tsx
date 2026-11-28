// 個別チャットの送信欄。文字と画像（ファイルか URL）を送る。送信先は /admin/chats の action `send`。
// Enter で送るか Shift+Enter で送るかを選べ、選択はこのブラウザに保存する。
// IME の変換を確定する Enter では送らない。入力中の表示（LINE の「入力中」）は既定で切り、オンにしたときだけ
// POST /api/chats/:id/loading を4秒に1回まで送る（CSRF の二重送信トークンを付ける）。
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '../Button';
import { Notification } from '../feedback';
import { Checkbox, Select, TextField } from '../form';
import { useCrmAction } from './useCrmAction';

const SEND_MODE_KEY = 'chat.sendMode';
const LOADING_KEY = 'lh_chat_show_loading_indicator';
const LOADING_SECONDS_KEY = 'lh_chat_loading_seconds';
const LOADING_THROTTLE_MS = 4_000;

type SendMode = 'enter' | 'shift-enter';

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 保存できなくても送信はできる
  }
}

function readCsrfCookie(): string | null {
  const match = document.cookie.split(';').map((p) => p.trim()).find((p) => p.startsWith('lh_csrf='));
  return match ? decodeURIComponent(match.slice('lh_csrf='.length)) : null;
}

export interface ChatComposerProps {
  friendId: string;
  friendName: string;
  /** Called after a successful send, e.g. to scroll the thread. */
  onSent?: () => void;
  autoFocus?: boolean;
}

export function ChatComposer({ friendId, friendName, onSent, autoFocus }: ChatComposerProps) {
  const send = useCrmAction('メッセージの送信に失敗しました。');
  const [text, setText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<SendMode>('enter');
  const [showLoading, setShowLoading] = useState(false);
  const [loadingSeconds, setLoadingSeconds] = useState('5');
  const [sent, setSent] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastLoading = useRef(0);
  const settingsId = `chat-settings${useId()}`;

  useEffect(() => {
    setMode(readStorage(SEND_MODE_KEY) === 'shift-enter' ? 'shift-enter' : 'enter');
    setShowLoading(readStorage(LOADING_KEY) === '1');
    const seconds = readStorage(LOADING_SECONDS_KEY);
    if (seconds && /^\d+$/.test(seconds)) setLoadingSeconds(seconds);
  }, []);

  // 会話を替えたら下書きと結果を消す。デスクトップでは入力欄にフォーカスする
  useEffect(() => {
    setText('');
    setImageUrl('');
    setFile(null);
    setSent(false);
    send.reset();
    if (fileRef.current) fileRef.current.value = '';
    if (autoFocus && window.matchMedia?.('(min-width: 64rem)').matches) textRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendId]);

  const notifyTyping = () => {
    if (!showLoading) return;
    const now = Date.now();
    if (now - lastLoading.current < LOADING_THROTTLE_MS) return;
    lastLoading.current = now;
    const token = readCsrfCookie();
    void fetch(`/api/chats/${encodeURIComponent(friendId)}/loading`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'X-CSRF-Token': token } : {}) },
      body: JSON.stringify({ loadingSeconds: Number(loadingSeconds) }),
    }).catch(() => {
      // 入力中の表示は失敗しても画面に出さない
    });
  };

  const submit = async () => {
    if (send.pending) return;
    setSent(false);
    const data: Record<string, unknown> = { friendId, content: text };
    if (file) data.image = file;
    else if (imageUrl.trim()) data.imageUrl = imageUrl.trim();
    if (await send.run('/admin/chats?send', data)) {
      setText('');
      setImageUrl('');
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      setSent(true);
      onSent?.();
      textRef.current?.focus({ preventScroll: true });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const wantsSend = mode === 'enter' ? !event.shiftKey : event.shiftKey;
    if (!wantsSend) return;
    event.preventDefault();
    void submit();
  };

  const textId = `chat-text${useId()}`;
  const hintId = `${textId}-hint`;
  const errorId = `${textId}-error`;
  const textError = send.fieldErrors.content;

  return (
    <form
      className="lc-crm-composer"
      aria-label={`${friendName}さんへの送信`}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {send.error && !send.fieldErrors.content && !send.fieldErrors.image && !send.fieldErrors.imageUrl && (
        <Notification type="error" title="メッセージの送信に失敗しました" headingLevel={3}>
          <p>{send.error}</p>
        </Notification>
      )}
      <div className={textError ? 'lc-field lc-field--invalid' : 'lc-field'}>
        <label className="lc-field__label" htmlFor={textId}>
          メッセージ
        </label>
        <p className="lc-field__hint" id={hintId}>
          {mode === 'enter' ? 'Enter で送信、Shift + Enter で改行します。' : 'Shift + Enter で送信、Enter で改行します。'}
        </p>
        <div className="lc-field__control">
          <textarea
            ref={textRef}
            id={textId}
            className="lc-textarea lc-crm-composer__text"
            rows={3}
            value={text}
            aria-describedby={textError ? `${hintId} ${errorId}` : hintId}
            aria-invalid={textError ? true : undefined}
            onChange={(e) => {
              setText(e.target.value);
              setSent(false);
              notifyTyping();
            }}
            onFocus={notifyTyping}
            onKeyDown={onKeyDown}
          />
        </div>
        {textError && (
          <p className="lc-field__error" id={errorId}>
            {textError}
          </p>
        )}
      </div>
      <details className="lc-crm-composer__more">
        <summary>画像を送る</summary>
        <div className="lc-stack lc-stack--sm">
          <div className={send.fieldErrors.image ? 'lc-field lc-field--invalid' : 'lc-field'}>
            <label className="lc-field__label" htmlFor={`${textId}-file`}>
              画像ファイル
            </label>
            <p className="lc-field__hint" id={`${textId}-file-hint`}>
              JPEG か PNG、1MB 以下。文字と一緒に送ると、画像を先に送ります。
            </p>
            <input
              ref={fileRef}
              id={`${textId}-file`}
              type="file"
              accept="image/jpeg,image/png"
              className="lc-crm-file"
              aria-describedby={`${textId}-file-hint`}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            {send.fieldErrors.image && <p className="lc-field__error">{send.fieldErrors.image}</p>}
          </div>
          <TextField
            label="または画像の URL"
            type="url"
            size="sm"
            hint="https:// で始まる URL。ファイルを選んだときは使いません。"
            value={imageUrl}
            error={send.fieldErrors.imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
          />
        </div>
      </details>
      <div className="lc-crm-composer__bar">
        <details className="lc-crm-composer__more" id={settingsId}>
          <summary>送信の設定</summary>
          <div className="lc-stack lc-stack--sm">
            <Select
              label="送信のキー"
              size="sm"
              value={mode}
              options={[
                { value: 'enter', label: 'Enter で送信' },
                { value: 'shift-enter', label: 'Shift + Enter で送信' },
              ]}
              onChange={(e) => {
                const next = e.target.value === 'shift-enter' ? 'shift-enter' : 'enter';
                setMode(next);
                writeStorage(SEND_MODE_KEY, next);
              }}
            />
            <Checkbox
              label="入力中に、友だちの画面へ「入力中」を表示する"
              checked={showLoading}
              onChange={(e) => {
                setShowLoading(e.target.checked);
                writeStorage(LOADING_KEY, e.target.checked ? '1' : '0');
              }}
            />
            {showLoading && (
              <TextField
                label="表示する秒数"
                type="number"
                size="sm"
                width={6}
                min={5}
                max={60}
                hint="5 から 60 秒まで。"
                value={loadingSeconds}
                onChange={(e) => {
                  setLoadingSeconds(e.target.value);
                  writeStorage(LOADING_SECONDS_KEY, e.target.value);
                }}
              />
            )}
          </div>
        </details>
        <span role="status" className="lc-crm-saved">
          {sent ? '送信しました' : ''}
        </span>
        <Button type="submit" icon="chevron-right" loading={send.pending} loadingText="送信中">
          送信
        </Button>
      </div>
    </form>
  );
}
