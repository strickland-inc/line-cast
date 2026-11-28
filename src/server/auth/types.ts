export type Role = 'owner' | 'admin' | 'staff';

/** 認証を通ったスタッフ。env の API_KEY・LEGACY_API_KEY は `{ id: 'env-owner', name: 'Owner', role: 'owner' }`。 */
export interface AuthenticatedStaff {
  id: string;
  name: string;
  role: Role;
}

export const ENV_OWNER: AuthenticatedStaff = Object.freeze({ id: 'env-owner', name: 'Owner', role: 'owner' });

declare module 'void' {
  interface CloudContextVariables {
    /**
     * middleware/05.auth.ts が入れる。staff 認証の /api ルートと、requirePageStaff() を呼んだページでは必ずある。
     * 公開のルートと任意認証の `GET /api/forms/:id` では無いことがある（そこでは optionalStaff(c) を使う）。
     */
    staff: AuthenticatedStaff;
  }
}
