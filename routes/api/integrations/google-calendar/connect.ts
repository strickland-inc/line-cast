// POST /api/integrations/google-calendar/connect（旧来の接続の登録）。トークンは暗号化して保存する
import { defineHandler } from 'void';
import { createConnection, readJsonObject, TokenEncryptionUnavailableError } from '../../../../src/server/calendar';
import { fail, ok } from '../../../../src/server/http';

export const POST = defineHandler(async (c) => {
  const body = await readJsonObject(c);
  if (typeof body.calendarId !== 'string' || !body.calendarId) return fail(c, 400, 'calendarId is required');
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  try {
    const row = await createConnection({
      calendarId: body.calendarId,
      authType: text(body.authType) ?? undefined,
      lineAccountId: text(body.lineAccountId),
      staffId: text(body.staffId),
      accessToken: text(body.accessToken),
      refreshToken: text(body.refreshToken),
      apiKey: text(body.apiKey),
    });
    return ok(
      c,
      { id: row.id, calendarId: row.calendarId, authType: row.authType, isActive: Boolean(row.isActive), createdAt: row.createdAt },
      201,
    );
  } catch (error) {
    if (error instanceof TokenEncryptionUnavailableError) return fail(c, 503, 'token_encryption_not_configured');
    throw error;
  }
});
