import { defineHandler } from 'void';

export const GET = defineHandler(() => new Response(null, { status: 302, headers: { Location: '/?page=book' } }));
