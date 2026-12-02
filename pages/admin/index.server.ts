import { defineHandler } from 'void/handler';
import type { Href } from 'void/routes';
import { ADMIN_HOME_PATH } from '../../src/server/admin-shell';

export const loader = defineHandler((c) => c.redirect(ADMIN_HOME_PATH as Href));
