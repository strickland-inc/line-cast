// /admin/form-submissions。フォームごとの回答件数・回答元アカウント・回答内容の閲覧と、フォーム名の変更。
// - フォームの選択、絞り込み、検索、ページを URL の query に置く（?form=・?filter=・?q=・?page=・?submission=）
// - 回答の表は、選択中のアカウントの友だちの回答を出す。?scope=all で全アカウント（友だちの無い回答も）
// - 一覧と回答の読み込みの失敗は画面に出す
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { readSelectedAccount } from '../../../src/server/admin-shell';
import { actionError, loadSafely, pageContext, pageGuard } from '../../../src/server/analytics/page';
import { getFormById, listFormsWithStats, parseFormFields, updateForm } from '../../../src/server/forms';
import { listFormSubmissionsForAccount } from '../../../src/server/forms/admin-views';
import { displayFormName, parseFormFilter, sortFormsByLatestAnswer } from '../../../src/ui/analytics/form-list';

export const head = defineHead(() => ({ title: 'フォーム回答' }));

export type Props = InferProps<typeof loader>;

const PAGE_SIZE = 20;

interface FieldDef {
  name: string;
  label: string;
}

function readPage(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function fieldDefs(raw: unknown[]): FieldDef[] {
  return raw.flatMap((f) => {
    if (!f || typeof f !== 'object') return [];
    const name = (f as { name?: unknown }).name;
    const label = (f as { label?: unknown }).label;
    if (typeof name !== 'string' || !name) return [];
    return [{ name, label: typeof label === 'string' && label ? label : name }];
  });
}

async function loadForms() {
  const rows = await listFormsWithStats();
  const nameCounts = new Map<string, number>();
  for (const { row } of rows) {
    const key = displayFormName(row.name).toLocaleLowerCase('ja-JP');
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  const forms = rows.map(({ row, lastSubmittedAt, usedByAccounts }) => {
    const name = displayFormName(row.name);
    const accountTotal = usedByAccounts.reduce((sum, a) => sum + Number(a.count), 0);
    return {
      id: row.id,
      name,
      isActive: Boolean(row.isActive),
      submitCount: row.submitCount ?? accountTotal,
      createdAt: row.createdAt,
      lastSubmittedAt,
      fieldCount: parseFormFields(row).length,
      duplicateName: (nameCounts.get(name.toLocaleLowerCase('ja-JP')) ?? 0) > 1,
      usedByAccounts: usedByAccounts.map((a) => ({ id: a.id, name: a.name, count: Number(a.count) })),
    };
  });
  return sortFormsByLatestAnswer(forms);
}

type FormView = Awaited<ReturnType<typeof loadForms>>[number];
type SubmissionView = Awaited<ReturnType<typeof listFormSubmissionsForAccount>>[number];

export const loader = defineHandler(async (c) => {
  const { accountId } = await pageContext(c);
  const account = await readSelectedAccount(c);
  const filter = parseFormFilter(c.req.query('filter'));
  const q = (c.req.query('q') ?? '').trim().slice(0, 100);
  const formId = c.req.query('form') ?? null;
  const scope = c.req.query('scope') === 'all' ? 'all' : 'account';
  const page = readPage(c.req.query('page'));
  const submissionId = c.req.query('submission') ?? null;

  const formsResult = await loadSafely('form-submissions:forms', loadForms, [] as FormView[]);
  const all = formsResult.data;
  const answered = all.filter((f) => f.lastSubmittedAt !== null).length;
  const needle = q.toLocaleLowerCase('ja-JP');
  const forms = all.filter((f) => {
    if (filter === 'answered' && !f.lastSubmittedAt) return false;
    if (filter === 'unanswered' && f.lastSubmittedAt) return false;
    if (!needle) return true;
    return (
      f.name.toLocaleLowerCase('ja-JP').includes(needle) ||
      f.usedByAccounts.some((a) => a.name.toLocaleLowerCase('ja-JP').includes(needle))
    );
  });

  let selected: {
    id: string;
    name: string;
    total: number;
    page: number;
    totalPages: number;
    columns: FieldDef[];
    extraCount: number;
    submissions: SubmissionView[];
    detail: SubmissionView | null;
    detailFields: FieldDef[];
  } | null = null;
  let selectedMissing = false;
  let submissionsFailed = false;

  if (formId) {
    const result = await loadSafely(
      'form-submissions:submissions',
      async () => {
        const form = await getFormById(formId);
        if (!form) return null;
        const list = await listFormSubmissionsForAccount(formId, scope === 'all' ? null : accountId);
        return { form, list };
      },
      null,
    );
    if (result.loadFailed) submissionsFailed = true;
    else if (!result.data) selectedMissing = true;
    else {
      const { form, list } = result.data;
      const defs = fieldDefs(parseFormFields(form));
      // 列は、回答に入っている項目を、フォームの定義の順に並べる（定義に無い項目は後ろ）
      const keys = new Set(list.flatMap((s) => Object.keys(s.data)));
      const ordered: FieldDef[] = [
        ...defs.filter((d) => keys.has(d.name)),
        ...[...keys].filter((k) => !defs.some((d) => d.name === k)).map((k) => ({ name: k, label: k })),
      ];
      const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
      const current = Math.min(page, totalPages);
      const detail = submissionId ? (list.find((s) => s.id === submissionId) ?? null) : null;
      selected = {
        id: form.id,
        name: displayFormName(form.name),
        total: list.length,
        page: current,
        totalPages,
        columns: ordered.slice(0, 4),
        extraCount: Math.max(0, ordered.length - 4),
        submissions: list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
        detail,
        // 詳細は定義の全項目を出し、定義に無い回答の項目を足す
        detailFields: [...defs, ...ordered.filter((o) => !defs.some((d) => d.name === o.name))],
      };
    }
  }

  return {
    forms,
    counts: { all: all.length, answered, unanswered: all.length - answered },
    loadFailed: formsResult.loadFailed,
    filter,
    q,
    scope,
    selected,
    selectedMissing,
    submissionsFailed,
    pageSize: PAGE_SIZE,
    nowMs: Date.now(),
    accountName: account ? (account.displayName ?? account.name) : null,
  };
});

const NAME_REQUIRED = 'フォーム名を入力してください';

const renameBody = z.object({
  id: z.string({ error: 'フォームが見つかりません。' }).min(1, { error: 'フォームが見つかりません。' }),
  name: z
    .string({ error: NAME_REQUIRED })
    .transform((v) => displayFormName(v))
    .pipe(z.string().min(1, { error: NAME_REQUIRED }).max(200, { error: 'フォーム名は200文字以内で入力してください' })),
});

// フォーム名の変更は全員ができる
export const actions = {
  rename: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: renameBody })(async (_c, { body }) => {
      const updated = await updateForm(body.id, { name: body.name });
      if (!updated) throw actionError(404, 'フォームが見つかりません。ページを再読み込みしてください。');
    }),
  ),
};
