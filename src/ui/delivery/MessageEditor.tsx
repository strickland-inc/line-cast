// 1通のメッセージの入力（種別と本文）。保存の形は messages.ts のとおり。
// 画像は URL の入力か、ファイルのアップロード（onUploadImage。ページの action を呼ぶ）。
import { useId, useState, type ChangeEvent } from 'react';
import { RadioGroup, TextField, Textarea } from '../form';
import { Icon } from '../Icon';
import { buildImageContent, MESSAGE_TYPE_LABEL, parseImageContent, type MessageType } from './messages';

export interface MessageValue {
  type: MessageType;
  content: string;
}

export interface MessageEditorProps {
  value: MessageValue;
  onChange: (value: MessageValue) => void;
  /** 選べる種別。既定は text・image・flex */
  types?: MessageType[];
  /** 本文の誤り（validateMessageContent の文）。本文の欄の下に出す */
  error?: string;
  /** 種別のラジオの name（同じ画面に2つ置くときは変える） */
  name?: string;
  /** テキストの欄の補足（差し込み変数の説明など） */
  textHint?: string;
  /** 画像ファイルを上げて URL を返す。省くと URL の入力だけ */
  onUploadImage?: (file: File) => Promise<string | null>;
  /** 種別を変えられないとき（テンプレートの編集など） */
  lockType?: boolean;
  required?: boolean;
}

const UPLOAD_TYPES = 'image/png,image/jpeg,image/gif,image/webp';

const FLEX_HINT = 'LINE の Flex Message の JSON を貼り付けてください。"type": "bubble" か "type": "carousel" から始まる形です。';

export function MessageEditor({
  value,
  onChange,
  types = ['text', 'image', 'flex'],
  error,
  name,
  textHint,
  onUploadImage,
  lockType,
  required = true,
}: MessageEditorProps) {
  const autoId = useId();
  const radioName = name ?? `message-type${autoId}`;
  const uploadId = `upload${autoId}`;
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  const setType = (type: string) => {
    if (type === value.type) return;
    // 形の違う本文は持ち越さない（画像の JSON がテキストに残らないように）
    onChange({ type: type as MessageType, content: '' });
  };

  const image = value.type === 'image' ? parseImageContent(value.content) : null;

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !onUploadImage) return;
    setUploading(true);
    setUploadStatus('アップロードしています');
    const url = await onUploadImage(file);
    setUploading(false);
    if (url) {
      onChange({ type: 'image', content: buildImageContent(url, url) });
      setUploadStatus(`「${file.name}」をアップロードしました。`);
    } else {
      setUploadStatus('アップロードできませんでした。');
    }
  };

  return (
    <div className="lc-message-editor lc-stack lc-stack--sm">
      {!lockType && types.length > 1 && (
        <RadioGroup
          label="メッセージの種類"
          name={radioName}
          inline
          value={value.type}
          onChange={setType}
          options={types.map((t) => ({ value: t, label: MESSAGE_TYPE_LABEL[t] }))}
        />
      )}
      {value.type === 'text' && (
        <Textarea
          label="本文"
          required={required}
          rows={6}
          hint={textHint}
          error={error}
          value={value.content}
          onChange={(e) => onChange({ type: 'text', content: e.target.value })}
        />
      )}
      {image && (
        <div className="lc-stack lc-stack--sm">
          <TextField
            label="画像の URL"
            required={required}
            type="url"
            inputMode="url"
            hint="https:// で始まる URL。JPEG か PNG、10MB 以下。"
            error={error}
            value={image.originalContentUrl}
            onChange={(e) => onChange({ type: 'image', content: buildImageContent(e.target.value, image.previewImageUrl === image.originalContentUrl ? e.target.value : image.previewImageUrl) })}
          />
          <TextField
            label="プレビュー画像の URL"
            type="url"
            inputMode="url"
            hint="トーク一覧に出る小さい画像。空なら上の画像を使います。"
            value={image.previewImageUrl === image.originalContentUrl ? '' : image.previewImageUrl}
            onChange={(e) => onChange({ type: 'image', content: buildImageContent(image.originalContentUrl, e.target.value) })}
          />
          {onUploadImage && (
            <div className="lc-upload">
              <label className="lc-upload__label" htmlFor={uploadId}>
                <Icon name="plus" size={20} />
                画像ファイルを選んでアップロード
              </label>
              <input
                id={uploadId}
                className="lc-upload__input"
                type="file"
                accept={UPLOAD_TYPES}
                disabled={uploading}
                aria-describedby={`${uploadId}-status`}
                onChange={onFile}
              />
              <p className="lc-upload__status" id={`${uploadId}-status`} role="status">
                {uploadStatus ?? 'PNG、JPEG、GIF、WebP。10MB まで。'}
              </p>
            </div>
          )}
        </div>
      )}
      {(value.type === 'flex' || value.type === 'carousel') && (
        <Textarea
          label="Flex メッセージの JSON"
          required={required}
          rows={12}
          hint={FLEX_HINT}
          error={error}
          spellCheck={false}
          className="lc-message-editor__json"
          value={value.content}
          onChange={(e) => onChange({ type: value.type, content: e.target.value })}
        />
      )}
    </div>
  );
}
