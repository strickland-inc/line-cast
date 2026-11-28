// /admin/auto-replies の読み取り。返信方法で選ぶテンプレートの一覧（全アカウント共通）。
import { templates } from '@schema';
import { asc, db } from 'void/db';

export async function listTemplateChoices() {
  return db
    .select({ id: templates.id, name: templates.name, messageType: templates.messageType })
    .from(templates)
    .orderBy(asc(templates.name));
}

export type TemplateChoice = Awaited<ReturnType<typeof listTemplateChoices>>[number];
