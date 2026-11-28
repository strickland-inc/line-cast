// /admin/webinars の3画面。loader と action（認証、役割、入力の誤り、DB への反映、動画のアップロード）と、主な表示。
import '../happy';
import { webinarComments, webinarCtas, webinars } from '@schema';
import { eq } from 'void/db';
import { describe, expect, it } from 'vite-plus/test';
import * as listPage from '../../../pages/admin/webinars/index.server';
import * as newPage from '../../../pages/admin/webinars/new.server';
import * as editPage from '../../../pages/admin/webinars/edit.server';
import WebinarsPage from '../../../pages/admin/webinars/index';
import EditWebinarPage from '../../../pages/admin/webinars/edit';
import { CommentsPanel } from '../../../src/ui/delivery/webinars/CommentsPanel';
import { checkCtaRows, CtasPanel } from '../../../src/ui/delivery/webinars/CtasPanel';
import { describeSchedule, parseCommentImport, parseMinSec, planUpload } from '../../../src/ui/delivery/webinars';
import { createStaff, testDb, testImages } from '../../helpers';
import { ssrPage } from '../analytics/render';
import { ssr } from '../dom';
import { callPage, loadProps } from './page-app';

const NOW = '2026-11-26T10:00:00.000+09:00';
const input = (over: Record<string, unknown> = {}) => ({
  title: '無料セミナー',
  slug: 'free-seminar',
  status: 'draft',
  videoPrefix: '',
  durationMinutes: 60,
  schedule: [{ type: 'daily', time: '20:00' }],
  cta: null,
  ...over,
});

async function seed() {
  await testDb().insert(webinars).values({
    id: 'w1', title: '既存のウェビナー', slug: 'existing', status: 'active', durationSeconds: 3600,
    scheduleJson: JSON.stringify([{ type: 'weekly', time: '20:00', days: [1, 3] }]), createdAt: NOW, updatedAt: NOW,
  } as never);
}

describe('model', () => {
  it('スケジュールの要約と時間の読み書き', () => {
    const times = ['10:00', '11:00', '12:00'].map((time) => ({ type: 'daily' as const, time }));
    expect(describeSchedule(times)).toEqual(['毎日 10:00〜12:00・60分間隔（3枠）']);
    expect(describeSchedule([{ type: 'weekly', time: '20:00', days: [3, 1] }])).toEqual(['毎週月・水 20:00']);
    expect(parseMinSec('45:00')).toBe(2700);
    expect(parseMinSec('90')).toBe(90);
    expect(parseMinSec('abc')).toBeNull();
  });

  it('JSON の取り込みは行番号つきで止める', () => {
    expect(parseCommentImport('{}')).toEqual({ error: 'JSON は配列にしてください' });
    const bad = parseCommentImport(JSON.stringify([{ atSeconds: 1, authorName: 'a', body: 'b' }, { atSeconds: 2, authorName: '', body: 'b' }]));
    expect(bad).toMatchObject({ error: expect.stringContaining('2行目が不正です') });
    expect(parseCommentImport(JSON.stringify([{ atSeconds: 1, authorName: 'a', body: 'b' }]))).toHaveProperty('rows');
  });

  it('CTA の表示時間の誤りは行番号つき', () => {
    const row = { time: 'x', kind: 'url' as const, formId: '', url: 'https://example.com', autoOpen: false, title: 't', body: '', buttonLabel: 'b' };
    expect(checkCtaRows([row, { ...row, time: '1:00' }])[0]!.time).toBe('1行目の表示時間が不正です（例 45:00 または秒数）。');
    expect(checkCtaRows([{ ...row, time: '1:00' }])[0]).toEqual({});
  });

  it('アップロードの計画は master.m3u8 と拡張子を確かめる', () => {
    const plan = planUpload([new File(['x'], 'a.ts'), new File(['x'], 'note.txt')]);
    expect(plan.skipped).toEqual(['note.txt']);
    expect(plan.problems.join()).toContain('master.m3u8');
  });
});

describe('一覧と作成', () => {
  it('未ログインは転送、staff は閲覧できるが作成できない', async () => {
    expect((await callPage(listPage, 'GET', '/admin/webinars')).status).toBe(302);
    await seed();
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(listPage, '/admin/webinars', { apiKey: staff.apiKey });
    expect(props.webinars).toHaveLength(1);
    expect(props.viewer.canManage).toBe(false);
    expect((await callPage(newPage, 'GET', '/admin/webinars/new', { apiKey: staff.apiKey })).status).toBe(403);
    expect((await callPage(newPage, 'POST', '/admin/webinars/new?create', { apiKey: staff.apiKey, json: input() })).status).toBe(403);
    expect((await callPage(listPage, 'POST', '/admin/webinars?delete', { apiKey: staff.apiKey, json: { id: 'w1' } })).status).toBe(403);
  });

  it('作成すると編集画面へ移り、入力の誤りは日本語で 400', async () => {
    const admin = await createStaff({ role: 'admin' });
    const bad = await callPage(newPage, 'POST', '/admin/webinars/new?create', { apiKey: admin.apiKey, json: input({ slug: 'A' }) });
    expect(bad.status).toBe(400);
    expect(bad.json().error).toMatch(/slug/);
    const res = await callPage(newPage, 'POST', '/admin/webinars/new?create', { apiKey: admin.apiKey, json: input({ cta: { label: '申込', url: 'https://example.com', showMinutes: 90 } }) });
    expect(res.status).toBe(303);
    const id = new URL(res.headers.get('location')!, 'https://x').searchParams.get('id')!;
    const [row] = await testDb().select().from(webinars).where(eq(webinars.id, id));
    expect(row).toMatchObject({ slug: 'free-seminar', durationSeconds: 3600 });
    expect(JSON.parse(row!.ctaJson!)).toMatchObject({ showAtSeconds: 5400 });
    const dup = await callPage(newPage, 'POST', '/admin/webinars/new?create', { apiKey: admin.apiKey, json: input() });
    expect(dup.status).toBe(409);
    expect(dup.json().error).toMatch(/使われています/);
  });

  it('削除は owner と admin だけ', async () => {
    await seed();
    const owner = await createStaff({ role: 'owner' });
    expect((await callPage(listPage, 'POST', '/admin/webinars?delete', { apiKey: owner.apiKey, json: { id: 'w1' } })).status).toBe(303);
    expect(await testDb().select().from(webinars)).toHaveLength(0);
  });
});

describe('編集', () => {
  it('id が無い、見つからないときは problem を返し、tab を読む', async () => {
    const staff = await createStaff({ role: 'staff' });
    expect((await loadProps(editPage, '/admin/webinars/edit', { apiKey: staff.apiKey })).problem).toBe('missing-id');
    expect((await loadProps(editPage, '/admin/webinars/edit?id=nope', { apiKey: staff.apiKey })).problem).toBe('not-found');
    await seed();
    const props = await loadProps(editPage, '/admin/webinars/edit?id=w1&tab=ctas', { apiKey: staff.apiKey });
    expect(props.tab).toBe('ctas');
    expect(props.webinar.title).toBe('既存のウェビナー');
    expect(props.analytics.summary.viewers).toBe(0);
  });

  it('設定の保存、CTA とコメントの保存は owner・admin だけ。保存は全件を置き換える', async () => {
    await seed();
    const staff = await createStaff({ role: 'staff' });
    const admin = await createStaff({ role: 'admin' });
    const url = '/admin/webinars/edit?id=w1';
    expect((await callPage(editPage, 'POST', `${url}&save`, { apiKey: staff.apiKey, json: { id: 'w1', ...input() } })).status).toBe(403);
    const saved = await callPage(editPage, 'POST', `${url}&save`, { apiKey: admin.apiKey, json: { id: 'w1', ...input({ title: '新しい題', slug: 'existing' }) } });
    expect(saved.status).toBe(303);
    expect((await testDb().select().from(webinars).where(eq(webinars.id, 'w1')))[0]!.title).toBe('新しい題');

    const ctas = [{ atSeconds: 2700, kind: 'url', title: '申込', body: '', buttonLabel: '申し込む', autoOpen: false, formId: null, url: 'https://example.com' }];
    const deniedCtas = await callPage(editPage, 'POST', `${url}&saveCtas`, { apiKey: staff.apiKey, json: { id: 'w1', ctas } });
    expect(deniedCtas.status).toBe(403);
    expect(deniedCtas.json().error).toBe('この操作にはowner権限が必要です');
    expect(await testDb().select().from(webinarCtas)).toHaveLength(0);
    expect((await callPage(editPage, 'POST', `${url}&saveCtas`, { apiKey: admin.apiKey, json: { id: 'w1', ctas } })).status).toBe(200);
    expect(await testDb().select().from(webinarCtas)).toHaveLength(1);
    const badCta = await callPage(editPage, 'POST', `${url}&saveCtas`, { apiKey: admin.apiKey, json: { id: 'w1', ctas: [{ ...ctas[0], url: 'ftp://x' }] } });
    expect(badCta.status).toBe(400);
    expect(badCta.json().error).toMatch(/URL/);
    expect(await testDb().select().from(webinarCtas)).toHaveLength(1);

    const comments = [{ atSeconds: 10, authorName: '田中', body: 'こんばんは' }];
    expect((await callPage(editPage, 'POST', `${url}&saveComments`, { apiKey: staff.apiKey, json: { id: 'w1', comments } })).status).toBe(403);
    expect(await testDb().select().from(webinarComments)).toHaveLength(0);
    expect((await callPage(editPage, 'POST', `${url}&saveComments`, { apiKey: admin.apiKey, json: { id: 'w1', comments } })).status).toBe(200);
    expect(await testDb().select().from(webinarComments)).toHaveLength(1);
    expect((await callPage(editPage, 'POST', `${url}&saveComments`, { apiKey: admin.apiKey, json: { id: 'w1', comments: [{ atSeconds: 1, authorName: '', body: 'x' }] } })).status).toBe(400);
  });

  it('動画をアップロードして公開に切り替える', async () => {
    await seed();
    const admin = await createStaff({ role: 'admin' });
    const staff = await createStaff({ role: 'staff' });
    const url = '/admin/webinars/edit?id=w1';
    const upload = (apiKey: string, path: string, text: string) => {
      const body = new FormData();
      body.set('id', 'w1');
      body.set('revision', '1700000000');
      body.set('path', path);
      body.set('file', new File([text], path.split('/').pop()!));
      return callPage(editPage, 'POST', `${url}&uploadAsset`, { apiKey, body });
    };
    expect((await upload(staff.apiKey, 'master.m3u8', 'x')).status).toBe(403);
    expect((await upload(admin.apiKey, 'notes.txt', 'x')).status).toBe(400);
    expect((await upload(admin.apiKey, 'master.m3u8', '#EXTM3U\n720p/index.m3u8\n')).status).toBe(200);
    expect((await upload(admin.apiKey, '720p/index.m3u8', '#EXTM3U\nseg_0.ts\n')).status).toBe(200);
    const early = await callPage(editPage, 'POST', `${url}&publishVideo`, { apiKey: admin.apiKey, json: { id: 'w1', revision: '1700000000', durationMinutes: 30 } });
    expect(early.status).toBe(400);
    expect(early.json().error).toMatch(/足りません/);
    expect((await upload(admin.apiKey, '720p/seg_0.ts', 'ts')).status).toBe(200);
    expect(await testImages().get('webinars/existing/1700000000/720p/seg_0.ts')).not.toBeNull();
    const ok = await callPage(editPage, 'POST', `${url}&publishVideo`, { apiKey: admin.apiKey, json: { id: 'w1', revision: '1700000000', durationMinutes: 30 } });
    expect(ok.status).toBe(200);
    const [row] = await testDb().select().from(webinars).where(eq(webinars.id, 'w1'));
    expect(row).toMatchObject({ videoPrefix: 'webinars/existing/1700000000', durationSeconds: 1800 });
  });
});

describe('画面', () => {
  const w = { id: 'w1', title: '無料セミナー', slug: 'free', status: 'active' as const, videoPrefix: null, durationSeconds: 3600, schedule: [{ type: 'daily' as const, time: '20:00' }], cta: null };
  it('一覧は h1 が1つで、staff には作成と削除を出さない。空のときは案内', () => {
    const staff = ssrPage(<WebinarsPage viewer={{ role: 'staff', canManage: false }} webinars={[w]} />).root;
    expect(staff.querySelectorAll('h1')).toHaveLength(1);
    expect(staff.textContent).toContain('公開中');
    expect(staff.textContent).toContain('/free');
    expect(staff.textContent).not.toContain('新しいウェビナー');
    expect(staff.querySelector('[aria-label="「無料セミナー」を削除"]')).toBeNull();
    const empty = ssrPage(<WebinarsPage viewer={{ role: 'owner', canManage: true }} webinars={[]} />).root;
    expect(empty.textContent).toContain('最初のウェビナーを作成');
  });

  it('編集画面は4つのタブと表を出す。id が無いときは案内', () => {
    const props = {
      viewer: { role: 'admin' as const, canManage: true }, tab: 'analytics' as const, problem: null, webinar: w, analytics: null, userComments: null,
      ctas: null, comments: null, forms: null, ctaSetting: null,
    };
    const root = ssrPage(<EditWebinarPage {...(props as never)} />).root;
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(root.textContent).toContain('分析データを読み込めませんでした');
    expect(root.textContent).toContain('保存を止めています');
    expect(root.textContent).toContain('動画のアップロード');
    const missing = ssrPage(<EditWebinarPage {...({ ...props, webinar: null, problem: 'missing-id' } as never)} />).root;
    expect(missing.textContent).toContain('ウェビナーが指定されていません');
  });

  it('権限の無い人には、CTA とコメントを見るだけにして、入力と保存のボタンを出さない', () => {
    const run = (async () => null) as never;
    const cta = { atSeconds: 2700, kind: 'url' as const, title: '申込', body: null, buttonLabel: '申し込む', autoOpen: false, formId: null, url: 'https://example.com' };
    const ctas = ssr(<CtasPanel webinarId="w1" ctas={[cta]} forms={[]} pending={false} run={run} readOnly />);
    expect(ctas.textContent).toContain('申込');
    expect(ctas.querySelector('input, textarea, select, button')).toBeNull();
    const editable = ssr(<CtasPanel webinarId="w1" ctas={[cta]} forms={[]} pending={false} run={run} />);
    expect(editable.textContent).toContain('CTA を保存');

    const comments = ssr(<CommentsPanel webinarId="w1" comments={[{ atSeconds: 10, authorName: '田中', body: 'こんばんは' }]} pending={false} run={run} readOnly />);
    expect(comments.textContent).toContain('こんばんは');
    expect(comments.querySelector('input, textarea, button')).toBeNull();
    const editableComments = ssr(<CommentsPanel webinarId="w1" comments={[]} pending={false} run={run} />);
    expect(editableComments.textContent).toContain('コメントを保存');
  });
});
