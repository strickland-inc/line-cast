import { templates } from '@schema';
import { asc, db } from 'void/db';

export async function listTemplateChoices() {
  return db
    .select({ id: templates.id, name: templates.name, messageType: templates.messageType })
    .from(templates)
    .orderBy(asc(templates.name));
}

export type TemplateChoice = Awaited<ReturnType<typeof listTemplateChoices>>[number];
