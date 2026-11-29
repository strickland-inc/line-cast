// src/styles/tokens.css の色の組み合わせのコントラスト比を数えて確かめる（WCAG 2.x の相対輝度）。
// 文字は 4.5:1 以上、部品の境界と意味を持つアイコンは 3:1 以上（デジタル庁デザインシステムの色の規則）。
// 強調色は LINE の緑。面の緑（key）には墨の文字を載せ、白地の文字と線には濃い緑（key-text、key-line）を使う。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';

const css = readFileSync(fileURLToPath(new URL('../../src/styles/tokens.css', import.meta.url)), 'utf8');

const raw = new Map<string, string>();
for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
  raw.set(m[1]!, m[2]!.trim());
}

/** Resolve a token through var() chains to a #rrggbb color. */
export function resolve(name: string, seen = new Set<string>()): string {
  if (seen.has(name)) throw new Error(`cycle at ${name}`);
  seen.add(name);
  const value = raw.get(name);
  if (!value) throw new Error(`unknown token ${name}`);
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (ref) return resolve(ref[1]!, seen);
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} is not a solid hex color: ${value}`);
  return value.toLowerCase();
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

type Pair = [fg: string, bg: string, min: number, what: string];

const TEXT = 4.5;
const UI = 3;

export const pairs: Pair[] = [
  // text
  ['--lc-color-text', '--lc-color-bg', TEXT, '本文'],
  ['--lc-color-text', '--lc-color-bg-subtle', TEXT, '本文（薄い背景）'],
  ['--lc-color-text-strong', '--lc-color-bg-muted', TEXT, '表の見出し'],
  ['--lc-color-text-muted', '--lc-color-bg', TEXT, '補足の文字'],
  ['--lc-color-text-muted', '--lc-color-bg-subtle', TEXT, '補足の文字（薄い背景）'],
  ['--lc-color-text-placeholder', '--lc-color-bg', TEXT, '入力欄の例文'],
  ['--lc-color-link', '--lc-color-bg', TEXT, 'リンク'],
  ['--lc-color-link-visited', '--lc-color-bg', TEXT, '訪問済みリンク'],
  ['--lc-color-link-hover', '--lc-color-bg', TEXT, 'リンク（ホバー）'],
  ['--lc-color-text-on-key', '--lc-color-key', TEXT, '主ボタン'],
  ['--lc-color-text-on-key', '--lc-color-key-hover', TEXT, '主ボタン（ホバー）'],
  ['--lc-color-text-on-key', '--lc-color-key-active', TEXT, '主ボタン（押下）'],
  ['--lc-color-key-text', '--lc-color-bg', TEXT, '副ボタン・テキストボタン'],
  ['--lc-color-key-text-hover', '--lc-color-key-outline-hover-bg', TEXT, '副ボタン（ホバー）'],
  ['--lc-color-key-text-active', '--lc-color-key-outline-active-bg', TEXT, '副ボタン（押下）'],
  ['--lc-color-key-text-hover', '--lc-color-key-text-hover-bg', TEXT, 'テキストボタン（ホバー）'],
  ['--lc-color-text-muted', '--lc-color-bg-hover', TEXT, 'LIFF のイベント枠（ホバー）の補足'],
  ['--lc-color-text-inverse', '--lc-color-error', TEXT, '危険ボタン'],
  ['--lc-color-text-inverse', '--lc-color-error-hover', TEXT, '危険ボタン（ホバー）'],
  ['--lc-color-key-text', '--lc-color-bg-selected', TEXT, 'メニューの選択中'],
  ['--lc-color-key-text', '--lc-color-bg-hover', TEXT, 'メニューの選択中（ホバー）'],
  ['--lc-color-danger-nav-text', '--lc-color-bg', TEXT, '緊急コントロール'],
  ['--lc-color-danger-nav-text', '--lc-color-danger-nav-bg', TEXT, '緊急コントロール（選択中）'],
  ['--lc-color-text-inverse', '--lc-color-count-bg', TEXT, '未対応の件数'],
  ['--lc-color-error', '--lc-color-bg', TEXT, 'エラー文・必須'],
  ['--lc-color-text', '--lc-color-error-bg', TEXT, '失敗の枠の本文'],
  ['--lc-color-success', '--lc-color-bg', TEXT, '成功の文字'],
  ['--lc-color-warning', '--lc-color-bg', TEXT, '注意の文字'],
  ['--lc-color-info', '--lc-color-bg', TEXT, 'お知らせの文字'],
  ['--lc-badge-neutral-text', '--lc-badge-neutral-bg', TEXT, 'バッジ（下書き）'],
  ['--lc-badge-info-text', '--lc-badge-info-bg', TEXT, 'バッジ（予約済み）'],
  ['--lc-badge-success-text', '--lc-badge-success-bg', TEXT, 'バッジ（送信完了）'],
  ['--lc-badge-warning-text', '--lc-badge-warning-bg', TEXT, 'バッジ（送信中）'],
  ['--lc-badge-danger-text', '--lc-badge-danger-bg', TEXT, 'バッジ（要確認）'],
  ['--lc-color-text-strong', '--lc-color-chat-in-bg', TEXT, '受信の吹き出し'],
  ['--lc-color-text-strong', '--lc-color-chat-out-bg', TEXT, '送信の吹き出し'],
  ['--lc-color-text-strong', '--lc-color-focus-ring', TEXT, 'フォーカス中のテキストボタン'],
  ['--lc-color-key-text', '--lc-color-focus-ring', TEXT, 'フォーカス中のテキストボタン（キー色）'],
  ['--lc-color-link', '--lc-color-focus-ring', TEXT, 'フォーカス中のリンク'],
  ['--lc-color-link-visited', '--lc-color-focus-ring', TEXT, 'フォーカス中の訪問済みリンク'],
  ['--lc-color-link-active', '--lc-color-focus-ring', TEXT, 'フォーカス中の押下中リンク'],
  ['--lc-color-link-active', '--lc-color-bg', TEXT, '押下中のリンク'],
  // boundaries and meaningful icons
  ['--lc-color-border-field', '--lc-color-bg', UI, '入力欄・チェックボックスの枠'],
  ['--lc-color-border-field', '--lc-color-bg-subtle', UI, '入力欄の枠（薄い背景）'],
  ['--lc-color-border', '--lc-color-bg', UI, '区切り線・カードの枠・タブの線'],
  ['--lc-color-border-table', '--lc-color-bg', UI, '表の行の線'],
  ['--lc-color-key-line', '--lc-color-bg', UI, 'チェック済みの枠・選択中のタブの線・グラフ'],
  ['--lc-color-text-on-key', '--lc-color-key', UI, 'チェック済みの印'],
  ['--lc-color-error', '--lc-color-bg', UI, 'エラーの枠'],
  ['--lc-color-success', '--lc-color-bg', UI, '成功の枠とアイコン'],
  ['--lc-color-warning', '--lc-color-bg', UI, '注意の枠とアイコン'],
  ['--lc-badge-neutral-border', '--lc-badge-neutral-bg', UI, 'バッジの枠（下書き）'],
  ['--lc-badge-info-border', '--lc-badge-info-bg', UI, 'バッジの枠（予約済み）'],
  ['--lc-badge-success-border', '--lc-badge-success-bg', UI, 'バッジの枠（送信完了）'],
  ['--lc-badge-warning-border', '--lc-badge-warning-bg', UI, 'バッジの枠（送信中）'],
  ['--lc-badge-danger-border', '--lc-badge-danger-bg', UI, 'バッジの枠（要確認）'],
  ['--lc-color-focus-outline', '--lc-color-bg', UI, 'フォーカスの外枠'],
  ['--lc-color-focus-outline', '--lc-color-focus-ring', UI, 'フォーカスの2層'],
  ['--lc-color-focus-outline', '--lc-color-key', UI, 'フォーカスの外枠（主ボタンの隣）'],
];

describe('token contrast', () => {
  it.each(pairs)('%s on %s ≥ %s (%s)', (fg, bg, min) => {
    expect(contrast(resolve(fg), resolve(bg))).toBeGreaterThanOrEqual(min);
  });

  it('prints the table', () => {
    const rows = pairs.map(([fg, bg, min, what]) => {
      const ratio = contrast(resolve(fg), resolve(bg));
      return `${ratio.toFixed(2).padStart(6)} (min ${min}) ${what}: ${fg} ${resolve(fg)} on ${bg} ${resolve(bg)}`;
    });
    if (process.env.PRINT_CONTRAST) console.log(rows.join('\n'));
    expect(rows).toHaveLength(pairs.length);
  });
});
