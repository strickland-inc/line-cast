import { defineHandler } from 'void';
import { fail } from '../../src/server/http';

export default defineHandler((c) => fail(c, 404, 'Not found'));
