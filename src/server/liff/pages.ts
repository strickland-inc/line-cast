// 友だち追加の入口が返す HTML（`/auth/line`、`/r/:ref`、`/r/:ref/help`、`/o`、`/auth/callback`）。
// 本文は 16px 以上、コントラストは 4.5:1 以上。値はすべて escapeHtml を通す（完了画面の pictureUrl を含む）。
import { escapeHtml } from '../acquisition/og';

const LINE_ICON =
  '<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect width="48" height="48" rx="12" fill="#06C755"/><path d="M24 12C17.37 12 12 16.58 12 22.2c0 3.54 2.35 6.65 5.86 8.47-.2.74-.76 2.75-.87 3.17-.14.55.2.54.42.39.18-.12 2.84-1.88 4-2.65.84.13 1.7.22 2.59.22 6.63 0 12-4.58 12-10.2S30.63 12 24 12z" fill="#fff"/></svg>';

const BASE_STYLE = `*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Noto Sans JP','Hiragino Sans','Helvetica Neue',system-ui,sans-serif;background:#f5f7f5;color:#1a1a1a;display:flex;justify-content:center;align-items:center;min-height:100vh;padding:16px;line-height:1.7}
.card{background:#fff;border-radius:16px;box-shadow:0 2px 20px rgba(0,0,0,0.06);text-align:center;max-width:480px;width:100%;padding:40px 28px;border:1px solid rgba(0,0,0,0.08)}
.line-icon{width:48px;height:48px;margin:0 auto 20px}
.line-icon svg{width:48px;height:48px}
h1{font-size:18px;font-weight:700;margin-bottom:24px}
.qr{background:#f9f9f9;border-radius:12px;padding:24px;display:inline-block;margin-bottom:24px;border:1px solid rgba(0,0,0,0.08)}
.qr img{display:block;width:240px;height:240px}
.hint{font-size:16px;color:#4d4d4d}
.footer{font-size:14px;color:#595959;margin-top:20px}
.btn{display:block;width:100%;padding:16px;border-radius:12px;font-size:17px;font-weight:700;text-decoration:none;text-align:center;color:#fff;background:#007a33}
.btn:focus-visible{outline:3px solid #004d24;outline-offset:2px}
.help{font-size:14px;color:#595959;margin-top:18px}
.help a{color:#007336;text-decoration:underline}
strong{color:#007a33}`;

function page(title: string, body: string, extraStyle = ''): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${BASE_STYLE}${extraStyle}</style>
</head>
<body>
${body}
</body>
</html>`;
}

/** PC 向け。LIFF の URL の QR を `/api/qr`（Worker の中で作る）で出す */
export function qrPage(liffTarget: string, options: { footer?: boolean } = {}): string {
  return page(
    'LINE で開く',
    `<main class="card">
<div class="line-icon">${LINE_ICON}</div>
<h1>スマートフォンで QR コードを読み取ってください</h1>
<div class="qr"><img src="/api/qr?size=240x240&amp;data=${escapeHtml(encodeURIComponent(liffTarget))}" alt="LINE を開く QR コード" width="240" height="240"></div>
<p class="hint">LINE アプリのカメラまたは<br>スマートフォンのカメラで読み取れます</p>
${options.footer === false ? '' : '<p class="footer">友だち追加で全機能を無料体験できます</p>'}
</main>`,
  );
}

/** Android の intent URL。LINE が無ければ同じ URL をブラウザで開く */
export function androidIntentUrl(liffTarget: string): string {
  const path = liffTarget.replace(/^https:\/\//, '');
  return `intent://${path}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=jp.naver.line.android;S.browser_fallback_url=${encodeURIComponent(liffTarget)};end`;
}

export interface DeviceKind {
  isMobile: boolean;
  isIOS: boolean;
  isAndroid: boolean;
}

export function detectDevice(userAgent: string | undefined): DeviceKind {
  const ua = (userAgent ?? '').toLowerCase();
  return {
    isMobile: /iphone|ipad|android|mobile/.test(ua),
    isIOS: /iphone|ipad|ipod/.test(ua),
    isAndroid: /android/.test(ua),
  };
}

/** スマートフォン向けの「LINEで開く」ボタン。iOS は長押しの案内を出す */
export function openInLinePage(input: { liffTarget: string; device: DeviceKind; message: string; helpUrl?: string }): string {
  const href = input.device.isAndroid ? androidIntentUrl(input.liffTarget) : input.liffTarget;
  const hint = input.device.isIOS ? '<p class="hint" style="font-size:14px;margin-top:10px">※開かない場合はボタンを<strong>長押し</strong>して「LINEで開く」を選択</p>' : '';
  const help = input.helpUrl ? `<p class="help">うまく開けない方は <a href="${escapeHtml(input.helpUrl)}">こちら</a></p>` : '';
  return page(
    'LINE で開く',
    `<main class="card" style="max-width:360px">
<div class="line-icon">${LINE_ICON}</div>
<h1>${escapeHtml(input.message)}</h1>
<a href="${escapeHtml(href)}" class="btn">LINEで開く</a>
${hint}
${help}
</main>`,
  );
}

/** `/r/:ref/help`。iOS は長押し、どの端末にも URL のコピーを案内する */
export function helpPage(displayUrl: string, device: DeviceKind): string {
  const browser = device.isIOS ? 'Safari' : device.isAndroid ? 'Chrome' : 'ブラウザ（iPhoneは Safari／Androidは Chrome）';
  const url = escapeHtml(displayUrl);
  const longPress = device.isIOS
    ? `<li class="method"><span class="num" aria-hidden="true">1</span><div><h2>長押しで開く（最も簡単）</h2><p>前のページに戻り、緑の「LINEで開く」ボタンを<strong>長押し</strong>。表示されたメニューから「<strong>LINEで開く</strong>」を選択してください。</p></div></li>`
    : '';
  const num = device.isIOS ? '2' : '1';
  return page(
    'LINEを開く方法',
    `<main class="card" style="text-align:left;max-width:400px">
<h1 style="text-align:center">LINEを開く方法</h1>
<ol class="methods">
${longPress}
<li class="method"><span class="num" aria-hidden="true">${num}</span><div><h2>${escapeHtml(browser)}で開く</h2><p>URLをコピーして${escapeHtml(browser)}のアドレスバーに貼り付け</p>
<div class="copy">
<div class="url" id="urlBox">${url}</div>
<button class="copy-btn" id="copyBtn" type="button" data-url="${url}">URLをコピー</button>
<p class="copy-hint" aria-live="polite" id="copyStatus">うまくコピーできない場合は上のURLを長押しで選択</p>
<ol class="steps"><li>ホームに戻る</li><li>${escapeHtml(browser)}を開く</li><li>アドレスバーに貼り付け</li><li>「LINEで開く」をタップ</li></ol>
</div></div></li>
</ol>
</main>
<script>
(function(){
  var btn=document.getElementById('copyBtn');var status=document.getElementById('copyStatus');var url=btn.getAttribute('data-url');
  function done(ok){btn.textContent=ok?'✓ コピーしました':'上のURLを長押しでコピー';if(ok)status.textContent='コピーしました';setTimeout(function(){btn.textContent='URLをコピー';},ok?2000:3000);}
  function fallback(text){try{var ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.focus();ta.select();var ok=document.execCommand('copy');document.body.removeChild(ta);return ok;}catch(e){return false;}}
  btn.addEventListener('click',function(){if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(url).then(function(){done(true);},function(){done(fallback(url));});}else{done(fallback(url));}});
})();
</script>`,
    `.methods{list-style:none}.method{display:flex;gap:12px;margin-bottom:20px}.num{flex-shrink:0;width:28px;height:28px;border-radius:50%;background:#007a33;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center}
h2{font-size:16px;font-weight:700;margin-bottom:6px}p{font-size:16px;color:#333}.copy{background:#f9f9f9;border-radius:12px;padding:16px;margin-top:8px}
.url{background:#fff;border:1px solid #767676;border-radius:8px;padding:10px 12px;margin-bottom:10px;font-family:ui-monospace,Menlo,monospace;font-size:14px;word-break:break-all;user-select:all;-webkit-user-select:all}
.copy-btn{display:block;width:100%;padding:12px;border:none;border-radius:10px;font-size:16px;font-weight:700;color:#fff;background:#007a33;cursor:pointer;margin-bottom:10px;font-family:inherit}
.copy-btn:focus-visible{outline:3px solid #004d24;outline-offset:2px}.copy-hint{font-size:14px;color:#595959;margin-bottom:8px}.steps{font-size:16px;padding-left:20px}`,
  );
}

/** `/auth/callback` の完了画面 */
export function completionPage(displayName: string, pictureUrl: string | null, ref: string): string {
  const picture = pictureUrl && /^https:\/\//.test(pictureUrl) ? `<img src="${escapeHtml(pictureUrl)}" alt="" width="48" height="48" style="border-radius:50%">` : '';
  return page(
    '登録完了',
    `<main class="card" style="max-width:400px">
<div aria-hidden="true" style="width:64px;height:64px;border-radius:50%;background:#007a33;color:#fff;font-size:32px;line-height:64px;margin:0 auto 16px">✓</div>
<h1 style="color:#007a33">登録完了！</h1>
<div style="display:flex;align-items:center;justify-content:center;gap:12px;margin:16px 0">${picture}<p style="font-weight:700">${escapeHtml(displayName)} さん</p></div>
<p class="hint">ありがとうございます！<br>これからお役立ち情報をお届けします。<br>このページは閉じて大丈夫です。</p>
${ref ? `<p class="footer">${escapeHtml(ref)}</p>` : ''}
</main>`,
  );
}

/** `/auth/callback` の失敗。200 で返す */
export function errorPage(message: string): string {
  return page('エラー', `<main class="card" style="max-width:400px"><h1 style="color:#c00">エラー</h1><p class="hint">${escapeHtml(message)}</p></main>`);
}

// 外部の手引きでなく、この Worker の導入ガイド（/setup）へ案内する。配備ごとに Webhook の URL まで正しく出せるため
export const LOGIN_SETUP_DOCS_URL = '/setup';

/** LINE ログインか LIFF が未設定のときの案内（503） */
export function loginUnconfiguredPage(): string {
  return page(
    'LINE ログインが未設定です',
    `<main class="card">
<h1>LINE ログインが未設定です</h1>
<p class="hint" style="margin-bottom:24px">このリンクを利用するには LINE ログインチャネルの設定が必要です。<br>管理者の方は、管理画面から LINE ログインチャネル（および LIFF）を設定してください。</p>
<a class="btn" href="${LOGIN_SETUP_DOCS_URL}" rel="noopener">設定ドキュメントを見る</a>
<p class="footer">設定が完了すると、このリンクは自動的に有効になります</p>
</main>`,
  );
}

export const POOL_UNAVAILABLE_TEXT = 'このリンクは現在利用できません。しばらくしてからお試しください。';
