// /api/automations の入力。必須の欠けの文は `name, eventType, actions are required`。
import { z } from 'zod';

const REQUIRED = 'name, eventType, actions are required';

export const createAutomationBody = z.object({
  name: z.string({ error: REQUIRED }).min(1, { error: REQUIRED }),
  eventType: z.string({ error: REQUIRED }).min(1, { error: REQUIRED }),
  actions: z.array(z.unknown(), { error: REQUIRED }),
  description: z.string().nullish(),
  conditions: z.record(z.string(), z.unknown()).nullish(),
  priority: z.number().int().nullish(),
  lineAccountId: z.string().nullish(),
});

export const updateAutomationBody = z.object({
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  eventType: z.string().optional(),
  conditions: z.record(z.string(), z.unknown()).optional(),
  actions: z.array(z.unknown()).optional(),
  isActive: z.boolean().optional(),
  priority: z.number().int().optional(),
});
