// 起動と友だち追加の流れ、`?page=book` の偽の API
import { ok, type MockRoute } from '../types';

function slotsFor(date: string, empty: boolean) {
  if (empty) return [];
  const hours = [10, 11, 13, 14, 15, 16];
  return hours.map((h, i) => ({
    startAt: `${date}T${String(h).padStart(2, '0')}:00:00+09:00`,
    endAt: `${date}T${String(h + 1).padStart(2, '0')}:00:00+09:00`,
    available: i !== 2,
  }));
}

export const routes: MockRoute[] = [
  { method: 'GET', path: /^\/api\/liff\/config$/, neverFail: true, handle: () => ok({ botBasicId: '@mock-oa', accountName: '試験用アカウント', accountId: 'acc-mock' }) },
  { method: 'POST', path: /^\/api\/liff\/link$/, neverFail: true, handle: () => ok({ userId: 'user-mock-0001', alreadyLinked: true }) },
  { method: 'POST', path: /^\/api\/liff\/send-form-link$/, handle: () => ({ status: 200, body: { success: true } }) },
  { method: 'POST', path: /^\/api\/affiliates\/click$/, neverFail: true, handle: () => ok(null, 201) },
  {
    method: 'GET',
    path: /^\/api\/integrations\/google-calendar\/slots$/,
    handle: (req) => ok(slotsFor(req.url.searchParams.get('date') ?? '2026-12-01', req.scenario.has('empty'))),
  },
  {
    method: 'POST',
    path: /^\/api\/integrations\/google-calendar\/book$/,
    handle: (req) => ok({ id: 'booking-mock-1', ...(req.body as object) }, 201),
  },
];
