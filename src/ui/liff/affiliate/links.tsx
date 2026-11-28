// 紹介リンクの行（URL、コピー、成果の数）と、案件用リンクの追加フォーム
import { useEffect, useRef, useState } from 'react';
import { Button, Notification, TextField, VisuallyHidden } from '../../index';
import { describeError, postAddLink, type AffiliateLinkData } from './api';

/** 1人が発行できるリンクの数（src/server/affiliates/self.ts の MAX_SELF_LINKS） */
export const MAX_SELF_LINKS = 20;

/**
 * 1. navigator.clipboard（安全な接続と許可が要る） 2. 選択した textarea への execCommand
 * 3. どちらも効かなければ false。呼び出し側が URL を選択して見せる（LIFF の WebView では 1 が使えないことがある）
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 次の方法へ
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    // display:none だと選択できないので、画面の外へ置く
    area.style.position = 'fixed';
    area.style.top = '-9999px';
    area.setAttribute('readonly', '');
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, area.value.length);
    const done = document.execCommand('copy');
    document.body.removeChild(area);
    return done;
  } catch {
    return false;
  }
}

function LinkCopy({ url, name }: { url: string; name: string }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const fieldRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    if (await copyText(url)) {
      setManual(false);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 4000);
      return;
    }
    setManual(true);
    setTimeout(() => fieldRef.current?.querySelector('input')?.select(), 0);
  };

  return (
    <div className="lc-aff-copy">
      <Button variant="secondary" size="md" icon={copied ? 'check' : undefined} onClick={copy}>
        コピー
        <VisuallyHidden>（{name}の URL）</VisuallyHidden>
      </Button>
      {/* 常に置いておく。あとから文が入ると読み上げられる */}
      <p role="status" className="lc-aff-copy__status">
        {copied && `${name}の URL をコピーしました`}
        {manual && '自動でコピーできませんでした。下の URL を選択してコピーしてください。'}
      </p>
      {manual && (
        <div ref={fieldRef}>
          <TextField label={`${name}の URL`} value={url} readOnly inputMode="url" onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
    </div>
  );
}

export function LinkRow({ link }: { link: AffiliateLinkData }) {
  const name = link.label ?? '紹介リンク';
  return (
    <li className="lc-aff-link">
      <p className="lc-aff-link__name">{name}</p>
      <p className="lc-aff-link__url">{link.url}</p>
      <LinkCopy url={link.url} name={name} />
      <dl className="lc-aff-counts">
        <div>
          <dt>クリック</dt>
          <dd>{link.clickCount}</dd>
        </div>
        <div>
          <dt>友だち追加</dt>
          <dd>{link.friendAdds}</dd>
        </div>
        <div>
          <dt>成果承認済み</dt>
          <dd>{link.conversionsApproved}</dd>
        </div>
        <div>
          <dt>審査中</dt>
          <dd>{link.conversionsPending}</dd>
        </div>
      </dl>
    </li>
  );
}

export interface AddOfferLinkFormProps {
  token: string;
  offerId: string;
  atLimit: boolean;
  onAdded: (link: AffiliateLinkData) => void;
}

export function AddOfferLinkForm({ token, offerId, atLimit, onAdded }: AddOfferLinkFormProps) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  if (atLimit) {
    return (
      <Notification type="warning" announce="none" headingLevel={4} title={`リンクの上限（${MAX_SELF_LINKS}本）に達しています`}>
        新しいリンクを作るには、運営へお問い合わせください。
      </Notification>
    );
  }

  const submit = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      onAdded(await postAddLink(token, label.trim() || null, offerId));
      setLabel('');
      close();
    } catch (err) {
      setError(describeError(err, 'リンクを発行できませんでした。'));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  function close() {
    setOpen(false);
    // フォームが消えるので、開いたボタンへフォーカスを戻す
    setTimeout(() => toggleRef.current?.focus(), 0);
  }

  if (!open) {
    return (
      <Button variant="secondary" icon="plus" ref={toggleRef} onClick={() => setOpen(true)}>
        この案件用のリンクを追加
      </Button>
    );
  }

  return (
    <form
      className="lc-aff-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <TextField
        label="リンクの名前"
        hint="例: X 用、Instagram 用。空のままでも発行できます"
        value={label}
        maxLength={100}
        autoFocus
        onChange={(e) => setLabel(e.target.value)}
        disabled={busy}
      />
      {error && (
        <Notification type="error" headingLevel={4} title="リンクを発行できませんでした">
          {error}
        </Notification>
      )}
      <div className="lc-aff-form__actions">
        <Button type="submit" loading={busy} loadingText="発行中">
          リンクを発行
        </Button>
        <Button
          variant="tertiary"
          disabled={busy}
          onClick={() => {
            setError(null);
            close();
          }}
        >
          やめる
        </Button>
      </div>
    </form>
  );
}
