import { describe, expect, it } from 'vite-plus/test';
import {
  collectData,
  collectPartial,
  emptyValues,
  resolveGateId,
  resolveXHarnessBaseUrl,
  splitLines,
  submitErrorMessage,
  validateRequired,
  webhookSuccessMessage,
  type FormField,
} from '../../../src/ui/liff/form/logic';

const fields: FormField[] = [
  { name: 'name', label: 'お名前', type: 'text', required: true },
  { name: 'contact', label: '連絡方法', type: 'radio', required: true, options: ['LINE', 'メール'] },
  { name: 'interests', label: '興味', type: 'checkbox', required: true, options: ['A', 'B', 'C'] },
];

describe('form logic', () => {
  it('reports each empty required field with the old sentence', () => {
    expect(validateRequired(fields, emptyValues(fields))).toEqual({
      name: 'お名前 は必須項目です',
      contact: '連絡方法 は必須項目です',
      interests: '興味 は必須項目です',
    });
    expect(validateRequired(fields, { name: '  ', contact: 'LINE', interests: ['A'] })).toEqual({ name: 'お名前 は必須項目です' });
  });

  it('collects raw data for submit, trimmed data for partial, checkboxes in option order', () => {
    const values = { name: ' 太郎 ', contact: '', interests: ['C', 'A'] };
    expect(collectData(fields, values)).toEqual({ name: ' 太郎 ', contact: '', interests: ['A', 'C'] });
    expect(collectPartial(fields, values)).toEqual({ name: '太郎', contact: '', interests: ['A', 'C'] });
  });

  it('uses the stored webhook origin whatever ?xh= says', () => {
    expect(resolveXHarnessBaseUrl('https://evil.example/', 'https://xh.example')).toBe('https://xh.example');
    expect(resolveXHarnessBaseUrl('https://xh.example/', 'https://xh.example')).toBe('https://xh.example');
    expect(resolveXHarnessBaseUrl('https://xh.example', null)).toBeNull();
  });

  it('prefers ?gate= for the gate id', () => {
    expect(resolveGateId('g1', 'g2')).toBe('g1');
    expect(resolveGateId(null, 'g2')).toBe('g2');
    expect(resolveGateId(null, null)).toBeNull();
  });

  it('turns flex JSON into a plain notice and splits both newline forms', () => {
    expect(webhookSuccessMessage('{"type":"flex"}')).toBe('特典をLINEでお送りしました！');
    expect(webhookSuccessMessage(null)).toBe('条件をクリアしました！');
    expect(splitLines('a\\nb\nc')).toEqual(['a', 'b', 'c']);
  });

  it('translates server error sentences', () => {
    expect(submitErrorMessage(401, 'Unauthorized')).toContain('LINE');
    expect(submitErrorMessage(400, 'This form is no longer accepting responses')).toBe('このフォームは現在受付を停止しています');
    expect(submitErrorMessage(400, '名前 は必須項目です')).toBe('名前 は必須項目です');
    expect(submitErrorMessage(500, 'HTTP 500')).toContain('送信に失敗');
  });
});
