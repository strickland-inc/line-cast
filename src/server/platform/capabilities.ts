// GET /api/capabilities が返す定数。MCP などのクライアントがこの値で機能を判定するので、line-harness-oss と同じ値を持つ
// （product の 'line-harness' と版 0.24.1 も変えない）。
export const HARNESS_VERSION = '0.24.1';
export const API_VERSION = 1;
export const CONNECTOR_VERSION = '2026-05-20';
export const MIN_APP_VERSION = '1.0.0';

export const FEATURES = [
  'friends',
  'broadcasts',
  'scenarios',
  'tracked_links',
  'forms',
  'staff',
  'tags',
  'templates',
  'scoring',
  'automations',
  'conversions',
  'affiliates',
  'chats',
  'conversations',
  'auto_replies',
  'rich_menus',
  'webhooks',
  'stripe',
  'line_accounts',
  'line-cross-link',
  'x-cross-link',
  'ig-cross-link',
] as const;

export function capabilities() {
  return {
    harness_kind: 'line' as const,
    harness_version: HARNESS_VERSION,
    api_version: API_VERSION,
    features: FEATURES,
    min_app_version: MIN_APP_VERSION,
    product: 'line-harness' as const,
    platform: 'line' as const,
    version: HARNESS_VERSION,
    connectorVersion: CONNECTOR_VERSION,
    identity: {
      primaryKey: 'line_friend_id' as const,
      supportedLinks: ['x_user_id', 'ig_igsid'] as const,
    },
    endpoints: {
      health: '/api/health',
      staffMe: '/api/staff/me',
      lineAccounts: '/api/line-accounts',
      friends: '/api/friends',
      broadcasts: '/api/broadcasts',
      scenarios: '/api/scenarios',
      trackedLinks: '/api/tracked-links',
      trackedLinkClicks: '/api/tracked-links/:id/clicks',
      forms: '/api/forms',
      tags: '/api/tags',
      chats: '/api/chats',
      liff: '/liff',
    },
  };
}
