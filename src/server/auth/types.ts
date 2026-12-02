export type Role = 'owner' | 'admin' | 'staff';

export interface AuthenticatedStaff {
  id: string;
  name: string;
  role: Role;
}

export const ENV_OWNER: AuthenticatedStaff = Object.freeze({ id: 'env-owner', name: 'Owner', role: 'owner' });

declare module 'void' {
  interface CloudContextVariables {
    staff: AuthenticatedStaff;
  }
}
