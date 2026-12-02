import type { Context } from 'hono';
import { defineHandler } from 'void';
import { processLinkClick, resolveTrackedLinkClick } from '../../src/server/acquisition';
import { fail } from '../../src/server/http';

async function runInBackground(c: Context, task: Promise<unknown>): Promise<void> {
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    await task;
  }
}

function redirect302(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}

export const GET = defineHandler(async (c) => {
  const outcome = await resolveTrackedLinkClick({
    linkId: c.req.param('linkId')!,
    requestUrl: c.req.url,
    userAgent: c.req.header('user-agent') ?? '',
    f: c.req.query('f') || undefined,
    fs: c.req.query('fs') || undefined,
    lt: c.req.query('lt') || undefined,
    lu: c.req.query('lu') || undefined,
  });
  switch (outcome.kind) {
    case 'not_found':
      return fail(c, 404, 'Link not found');
    case 'invalid_destination':
      return fail(c, 400, 'Invalid link destination');
    case 'og':
      return c.html(outcome.html);
    case 'redirect':
      return redirect302(outcome.location);
    case 'app_redirect':
      await runInBackground(c, processLinkClick(outcome.link, outcome.friendId));
      return c.html(outcome.html);
    case 'destination':
      await runInBackground(c, processLinkClick(outcome.link, outcome.friendId));
      return redirect302(outcome.location);
  }
});
