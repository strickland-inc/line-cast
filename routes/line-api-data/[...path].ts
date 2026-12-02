import { defineHandler } from 'void';
import { handleLineProxy } from '../../src/server/platform/line-proxy';

export default defineHandler((c) => handleLineProxy(c, 'data'));
