// イベントバスのハンドラの読み込み。handlers/ の全ファイルが循環なしに読め、段が 1 か 2 であること。
import { describe, expect, it } from 'vite-plus/test';
import { loadEventHandlers, type EventHandler } from '../../src/server/events/bus';

const files = import.meta.glob<{ default: EventHandler }>('../../src/server/events/handlers/*.ts');

describe('イベントバスのハンドラ', () => {
  it('handlers/ の全ファイルが読み込め、名前と段（1 か 2）を持つ', async () => {
    const paths = Object.keys(files);
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      const mod = await files[path]!();
      expect(mod.default, path).toBeTruthy();
      expect([1, 2], path).toContain(mod.default.stage);
      expect(typeof mod.default.name, path).toBe('string');
      expect(typeof mod.default.handle, path).toBe('function');
    }
  });

  it('fireEvent の読み込みは全ファイルを1回ずつ、名前の順に返す', async () => {
    const handlers = await loadEventHandlers();
    expect(handlers).toHaveLength(Object.keys(files).length);
    const names = handlers.map((h) => h.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(new Set(names).size).toBe(names.length);
    expect(await loadEventHandlers()).toBe(handlers);
  });
});
