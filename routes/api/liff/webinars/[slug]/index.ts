import { defineHandler } from 'void';
import { getViewerState, handleLiff } from '../../../../../src/server/webinars';

export const GET = defineHandler((c) => handleLiff(c, getViewerState));
