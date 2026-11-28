import { describe, expect, it } from 'vite-plus/test';
import { call, setEnv, testImages } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PNG_BASE64 = btoa(String.fromCharCode(...PNG_BYTES));

describe('POST /api/images', () => {
  it('base64 の JSON を受け、201 で key と公開 URL を返す', async () => {
    setEnv({ WORKER_URL: 'https://cast.example.test' });
    const res = await call('POST', '/api/images', { bearer: FAKE_ENV_KEY, json: { data: PNG_BASE64, filename: 'a.png' } });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data.key).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(data).toEqual({ id: data.key.slice(0, 36), key: data.key, url: `https://cast.example.test/images/${data.key}`, mimeType: 'image/png', size: PNG_BYTES.length });
    const stored = testImages().objects.get(data.key)!;
    expect(stored.httpMetadata.contentType).toBe('image/png');
    expect(stored.customMetadata.originalFilename).toBe('a.png');
    expect([...stored.data]).toEqual([...PNG_BYTES]);
  });

  it('data URI の mime を使う（jpeg は .jpg）', async () => {
    const res = await call('POST', '/api/images', { bearer: FAKE_ENV_KEY, json: { data: `data:image/jpeg;base64,${PNG_BASE64}` } });
    expect(res.json().data.key).toMatch(/\.jpg$/);
    expect(res.json().data.mimeType).toBe('image/jpeg');
    expect(res.json().data.url).toMatch(/^https:\/\/linecast\.test\/images\//);
  });

  it('生のバイナリは Content-Type の ; より前を mime にする', async () => {
    const res = await call('POST', '/api/images', {
      bearer: FAKE_ENV_KEY,
      body: PNG_BYTES,
      headers: { 'content-type': 'image/webp; charset=binary' },
    });
    expect(res.status).toBe(201);
    expect(res.json().data.key).toMatch(/\.webp$/);
  });

  it.each([
    [{ json: {} }, 'data (base64) is required'],
    [{ json: { data: PNG_BASE64, mimeType: 'image/svg+xml' } }, 'Unsupported image type: image/svg+xml. Allowed: image/png, image/jpeg, image/gif, image/webp'],
    [{ body: new Uint8Array(10 * 1024 * 1024 + 1), headers: { 'content-type': 'image/png' } }, 'Image too large (max 10MB)'],
  ])('入力の誤りは 400 %#', async (options, error) => {
    const res = await call('POST', '/api/images', { bearer: FAKE_ENV_KEY, ...options });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error });
    expect(testImages().objects.size).toBe(0);
  });

  it('未認証は 401', async () => {
    const res = await call('POST', '/api/images', { json: { data: PNG_BASE64 } });
    expect(res.status).toBe(401);
  });
});

describe('GET /images/:key', () => {
  it('認証なしで画像を返す。immutable、ETag、nosniff', async () => {
    await testImages().put('abc.png', PNG_BYTES, { httpMetadata: { contentType: 'image/png' } });
    const res = await call('GET', '/images/abc.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('etag')).toBe('abc.png');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.raw.arrayBuffer())).toEqual(PNG_BYTES);
  });

  it('メタが無ければ image/png', async () => {
    await testImages().put('plain', PNG_BYTES);
    expect((await call('GET', '/images/plain')).headers.get('content-type')).toBe('image/png');
  });

  it.each(['/images/missing.png', '/images/rich-menus%2Fa%2Fb.png', '/images/a%5Cb.png'])('%s は 404', async (path) => {
    await testImages().put('rich-menus/a/b.png', PNG_BYTES);
    await testImages().put('a\\b.png', PNG_BYTES);
    const res = await call('GET', path);
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Image not found' });
  });
});

describe('DELETE /api/images/:key', () => {
  it('消して data:null。無い key でも成功', async () => {
    await testImages().put('abc.png', PNG_BYTES);
    const res = await call('DELETE', '/api/images/abc.png', { bearer: FAKE_ENV_KEY });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(testImages().objects.has('abc.png')).toBe(false);
    expect((await call('DELETE', '/api/images/none.png', { bearer: FAKE_ENV_KEY })).status).toBe(200);
  });

  it('`%2F` で他の領域（rich-menus/ など）を消せない', async () => {
    await testImages().put('rich-menus/acc/grp/page/1.png', PNG_BYTES);
    const res = await call('DELETE', '/api/images/rich-menus%2Facc%2Fgrp%2Fpage%2F1.png', { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Image not found' });
    expect(testImages().objects.has('rich-menus/acc/grp/page/1.png')).toBe(true);
  });

  it('未認証は 401', async () => {
    await testImages().put('abc.png', PNG_BYTES);
    expect((await call('DELETE', '/api/images/abc.png')).status).toBe(401);
    expect(testImages().objects.has('abc.png')).toBe(true);
  });
});
