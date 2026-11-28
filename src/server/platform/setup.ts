// GET /setup（導入ガイド）と、ルートが返す簡単な HTML の共通の枠（/admin/sso の拒否画面でも使う）。
// line-harness-oss の create-line-harness は使わず、この配備の手順を案内する。
import tokensCss from '../../styles/tokens.css?raw';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const PAGE_CSS = `
*, *::before, *::after { box-sizing: border-box; }
* { margin: 0; }
html { font-family: var(--lc-font-family); }
body {
  min-height: 100dvh;
  background-color: var(--lc-color-bg-subtle);
  color: var(--lc-color-text);
  font-size: var(--lc-font-size-body);
  line-height: var(--lc-line-height-body);
  letter-spacing: var(--lc-letter-spacing);
  overflow-wrap: anywhere;
}
main {
  max-width: var(--lc-measure);
  margin-inline: auto;
  padding: var(--lc-space-48) var(--lc-space-16) var(--lc-space-64);
}
.card {
  background-color: var(--lc-color-bg);
  border: 1px solid var(--lc-color-border);
  border-radius: var(--lc-radius-card);
  padding: var(--lc-space-32) var(--lc-space-24);
}
h1 {
  font-size: var(--lc-font-size-h1);
  line-height: var(--lc-line-height-heading);
  letter-spacing: var(--lc-letter-spacing-heading);
  color: var(--lc-color-text-strong);
  margin-bottom: var(--lc-space-16);
}
h2 {
  font-size: var(--lc-font-size-h3);
  line-height: var(--lc-line-height-heading);
  color: var(--lc-color-text-strong);
  margin-top: var(--lc-space-32);
  margin-bottom: var(--lc-space-8);
}
p + p, p + ol, ol + p, p + ul { margin-top: var(--lc-space-12); }
ol, ul { padding-left: var(--lc-space-24); }
li + li { margin-top: var(--lc-space-8); }
code {
  font-family: var(--lc-font-family-mono);
  background-color: var(--lc-color-bg-muted);
  border-radius: var(--lc-radius-sm);
  padding: 0 var(--lc-space-4);
}
a { color: var(--lc-color-link); text-decoration: underline; text-underline-offset: 0.2em; }
a:hover { color: var(--lc-color-link-hover); }
a:focus-visible {
  outline: var(--lc-focus-outline-width) solid var(--lc-color-focus-outline);
  outline-offset: var(--lc-focus-outline-offset);
  box-shadow: 0 0 0 calc(var(--lc-focus-outline-offset) + var(--lc-focus-outline-width)) var(--lc-color-focus-ring);
  border-radius: var(--lc-focus-radius);
}
.muted { color: var(--lc-color-text-muted); }
`;

/**
 * 1 枚の HTML。title と本文の HTML を受ける。本文はこのファイルとルートが組み立てたものだけを渡す
 * （外から来た文字は escapeHtml を通してから入れる）。
 */
export function htmlDocument(options: { title: string; bodyHtml: string; noindex?: boolean }): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${options.noindex ? '<meta name="robots" content="noindex">\n' : ''}<title>${escapeHtml(options.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&display=swap">
<style>
${tokensCss}
${PAGE_CSS}
</style>
</head>
<body>
<main>
${options.bodyHtml}
</main>
</body>
</html>`;
}

/** 見出しと短い文だけのカード */
export function messagePage(title: string, messageHtml: string, options: { noindex?: boolean } = {}): string {
  return htmlDocument({
    title,
    noindex: options.noindex,
    bodyHtml: `<div class="card">\n<h1>${escapeHtml(title)}</h1>\n<p>${messageHtml}</p>\n</div>`,
  });
}

export const SETUP_TITLE = 'LINE CAST 導入ガイド';

/** `GET /setup` の HTML。workerUrl は Webhook の URL の表示に使う（env WORKER_URL か要求の origin） */
export function setupPage(workerUrl: string): string {
  const base = escapeHtml(workerUrl.replace(/\/+$/, ''));
  return htmlDocument({
    title: SETUP_TITLE,
    bodyHtml: `<div class="card">
<h1>${SETUP_TITLE}</h1>
<p>LINE 公式アカウントを LINE CAST につなぐ手順である。上から順に進める。</p>

<h2>1. Messaging API のチャネルを用意する</h2>
<ol>
<li><a href="https://developers.line.biz/console/">LINE Developers コンソール</a>で、公式アカウントの Messaging API チャネルを開く。</li>
<li>「チャネル基本設定」のチャネル ID とチャネルシークレット、「Messaging API 設定」のチャネルアクセストークン（長期）を控える。</li>
</ol>

<h2>2. 管理画面にアカウントを登録する</h2>
<ol>
<li><a href="/admin/login">管理画面</a>に、owner の API キーでログインする。</li>
<li>「LINE アカウント」の画面で、控えたチャネル ID、チャネルシークレット、チャネルアクセストークンを登録する。</li>
</ol>

<h2>3. Webhook をつなぐ</h2>
<ol>
<li>LINE Developers の「Messaging API 設定」で、Webhook URL に <code>${base}/webhook</code> を入れ、「検証」が成功することを確かめる。</li>
<li>「Webhook の利用」をオンにする。</li>
<li>LINE Official Account Manager の「応答設定」で、あいさつメッセージと応答メッセージの既定の設定をオフにする。オンのままだと、その送信が LINE CAST の記録に残らない。</li>
</ol>

<h2>4. LINE ログインと LIFF を設定する（任意）</h2>
<p>友だち追加の経路の計測、フォーム、予約を使うときに要る。</p>
<ol>
<li>同じプロバイダーに LINE ログインのチャネルを作り、LIFF アプリを追加する。エンドポイント URL は <code>${base}/</code> にする。</li>
<li>管理画面の「LINE アカウント」で、ログインのチャネル ID とチャネルシークレット、LIFF ID を登録する。</li>
</ol>

<h2>5. 担当者を招く</h2>
<p>「スタッフ管理」の画面で担当者を追加し、表示された API キーを本人に渡す。キーはその画面で一度だけ表示される。</p>

<p class="muted">分からないことは、LINE CAST の管理者に問い合わせる。</p>
</div>`,
  });
}
