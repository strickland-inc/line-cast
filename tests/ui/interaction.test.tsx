// キーボードで操作する部品: タブ（矢印キー）、ダイアログ（フォーカスの閉じ込め、Esc、フォーカスの戻り）、スイッチ、処理中のボタン。
import './happy';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { Button, ConfirmDialog, Dialog, Switch, Tabs } from '../../src/ui';
import { click, key, mount, type Mounted } from './dom';

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const tabs = [
  { id: 'a', label: 'アフィリエイター', panel: <p>一覧A</p> },
  { id: 'b', label: 'ASP 案件', badge: 3, panel: <p>一覧B</p> },
  { id: 'c', label: '成果承認', panel: <p>一覧C</p> },
];

describe('Tabs', () => {
  it('wires tablist, tabs and panels with ARIA', () => {
    mounted = mount(<Tabs label="アフィリエイト" tabs={tabs} />);
    const list = mounted.container.querySelector('[role=tablist]')!;
    expect(list.getAttribute('aria-label')).toBe('アフィリエイト');
    const tabEls = mounted.container.querySelectorAll('[role=tab]');
    expect(tabEls).toHaveLength(3);
    tabEls.forEach((tab) => {
      const panel = mounted!.container.querySelector(`[id="${tab.getAttribute('aria-controls')}"]`)!;
      expect(panel.getAttribute('role')).toBe('tabpanel');
      expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
    });
    expect(tabEls[0]!.getAttribute('aria-selected')).toBe('true');
    expect(tabEls[0]!.getAttribute('tabindex')).toBe('0');
    expect(tabEls[1]!.getAttribute('tabindex')).toBe('-1');
  });

  it('moves with arrow keys (wrapping), Home and End, selecting as it goes', () => {
    mounted = mount(<Tabs label="アフィリエイト" tabs={tabs} />);
    const tabEls = () => [...mounted!.container.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    const visiblePanel = () =>
      [...mounted!.container.querySelectorAll<HTMLElement>('[role=tabpanel]')].find((p) => !p.hidden)!.textContent;

    tabEls()[0]!.focus();
    key(tabEls()[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(tabEls()[1]);
    expect(tabEls()[1]!.getAttribute('aria-selected')).toBe('true');
    expect(tabEls()[1]!.getAttribute('tabindex')).toBe('0');
    expect(tabEls()[0]!.getAttribute('tabindex')).toBe('-1');
    expect(visiblePanel()).toBe('一覧B');

    key(tabEls()[1]!, 'End');
    expect(document.activeElement).toBe(tabEls()[2]);
    key(tabEls()[2]!, 'ArrowRight');
    expect(document.activeElement).toBe(tabEls()[0]);
    key(tabEls()[0]!, 'ArrowLeft');
    expect(document.activeElement).toBe(tabEls()[2]);
    key(tabEls()[2]!, 'Home');
    expect(document.activeElement).toBe(tabEls()[0]);
    expect(visiblePanel()).toBe('一覧A');
  });

  it('reports selection to a controlled parent', () => {
    const onSelect = vi.fn();
    mounted = mount(<Tabs label="t" tabs={tabs} selectedId="b" onSelect={onSelect} />);
    const tabEls = mounted.container.querySelectorAll<HTMLButtonElement>('[role=tab]');
    expect(tabEls[1]!.getAttribute('aria-selected')).toBe('true');
    click(tabEls[2]!);
    expect(onSelect).toHaveBeenCalledWith('c');
  });
});

function DialogHarness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" id="opener" onClick={() => setOpen(true)}>
        タグを作成
      </button>
      <Dialog
        open={open}
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
        title="タグを作成"
        description="名前を付けます。"
        actions={
          <>
            <button type="button" id="cancel" onClick={() => setOpen(false)}>
              キャンセル
            </button>
            <button type="button" id="ok">
              作成する
            </button>
          </>
        }
      >
        <label htmlFor="tag">タグ名</label>
        <input id="tag" />
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('is a modal named by its heading and described by its description', () => {
    mounted = mount(<DialogHarness />);
    const dialog = mounted.container.querySelector('dialog')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const title = mounted.container.querySelector(`[id="${dialog.getAttribute('aria-labelledby')}"]`)!;
    expect(title.tagName).toBe('H2');
    expect(title.textContent).toBe('タグを作成');
    expect(mounted.container.querySelector(`[id="${dialog.getAttribute('aria-describedby')}"]`)!.textContent).toBe(
      '名前を付けます。',
    );
  });

  it('opens with focus on the first field, traps Tab, closes on Esc and returns focus', () => {
    const onClose = vi.fn();
    mounted = mount(<DialogHarness onClose={onClose} />);
    const opener = mounted.container.querySelector<HTMLButtonElement>('#opener')!;
    const dialog = mounted.container.querySelector('dialog')!;
    opener.focus();
    click(opener);
    expect(dialog.open).toBe(true);
    expect(document.activeElement?.id).toBe('tag');

    // Tab from the last control wraps to the first; Shift+Tab from the first wraps to the last.
    const ok = mounted.container.querySelector<HTMLButtonElement>('#ok')!;
    ok.focus();
    key(ok, 'Tab');
    expect(document.activeElement?.textContent).toBe('閉じる');
    key(document.activeElement!, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(ok);

    key(document.activeElement!, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('closes from its 閉じる button', () => {
    mounted = mount(<DialogHarness />);
    click(mounted.container.querySelector('#opener')!);
    const dialog = mounted.container.querySelector('dialog')!;
    const close = [...dialog.querySelectorAll('button')].find((b) => b.textContent === '閉じる')!;
    click(close);
    expect(dialog.open).toBe(false);
  });
});

describe('ConfirmDialog', () => {
  function Harness({ onConfirm }: { onConfirm: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" id="delete" onClick={() => setOpen(true)}>
          削除
        </button>
        <ConfirmDialog
          open={open}
          title="タグを削除しますか？"
          confirmLabel="削除する"
          danger
          onConfirm={onConfirm}
          onCancel={() => setOpen(false)}
        >
          <p>この操作は取り消せません。</p>
        </ConfirmDialog>
      </>
    );
  }

  it('is an alertdialog that starts on the cancel button', () => {
    const onConfirm = vi.fn();
    mounted = mount(<Harness onConfirm={onConfirm} />);
    click(mounted.container.querySelector('#delete')!);
    const dialog = mounted.container.querySelector('dialog')!;
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(document.activeElement?.textContent).toBe('キャンセル');
    const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent === '削除する')!;
    expect(confirm.className).toContain('lc-button--danger');
    click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    key(document.activeElement ?? dialog, 'Escape');
    expect(dialog.open).toBe(false);
  });
});

describe('Switch and Button', () => {
  it('exposes the switch state with role=switch and aria-checked', () => {
    function Harness() {
      const [on, setOn] = useState(false);
      return <Switch label="有効" checked={on} onChange={setOn} />;
    }
    mounted = mount(<Harness />);
    const sw = mounted.container.querySelector('[role=switch]')!;
    const labelId = sw.getAttribute('aria-labelledby')!;
    expect(mounted.container.querySelector(`[id="${labelId}"]`)!.textContent).toBe('有効');
    expect(sw.getAttribute('aria-checked')).toBe('false');
    click(sw);
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });

  it('ignores clicks while loading', () => {
    const onClick = vi.fn();
    mounted = mount(
      <Button loading onClick={onClick}>
        保存する
      </Button>,
    );
    click(mounted.container.querySelector('button')!);
    expect(onClick).not.toHaveBeenCalled();
  });
});
