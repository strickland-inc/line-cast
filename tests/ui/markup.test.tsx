// 部品をサーバーで描いた HTML に、アクセシビリティに効く印（ラベル、aria 属性、役割）が入っているかを見る。
import './happy';
import { describe, expect, it } from 'vite-plus/test';
import type { Href } from 'void/routes';
import {
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  ErrorState,
  Icon,
  LinkButton,
  LoadingState,
  Notification,
  PageHeader,
  Pagination,
  RadioGroup,
  Select,
  SkipLink,
  StatCard,
  StatusBadge,
  Textarea,
  TextField,
  pageItems,
} from '../../src/ui';
import { describedText, ssr } from './dom';

describe('Button', () => {
  it('defaults to type=button and keeps its label', () => {
    const root = ssr(<Button>保存する</Button>);
    const button = root.querySelector('button')!;
    expect(button.getAttribute('type')).toBe('button');
    expect(button.textContent).toBe('保存する');
    expect(button.hasAttribute('aria-busy')).toBe(false);
  });

  it('marks the loading state with aria-busy and aria-disabled, and says so in text', () => {
    const button = ssr(<Button loading>保存する</Button>).querySelector('button')!;
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    // still focusable: not the disabled attribute
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.textContent).toContain('処理中');
  });

  it('hides decorative icons from assistive technology', () => {
    const button = ssr(<Button icon="plus">新規配信</Button>).querySelector('button')!;
    expect(button.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders LinkButton as a real link', () => {
    const a = ssr(<LinkButton href={'/admin/friends' as Href}>友だち一覧</LinkButton>).querySelector('a')!;
    expect(a.getAttribute('href')).toBe('/admin/friends');
    expect(a.className).toContain('lc-button');
  });
});

describe('Icon', () => {
  it('is hidden when decorative and named when it carries meaning', () => {
    expect(
      ssr(<Icon name="check" />)
        .querySelector('svg')!
        .getAttribute('aria-hidden'),
    ).toBe('true');
    const named = ssr(<Icon name="error" label="エラー" />).querySelector('svg')!;
    expect(named.getAttribute('role')).toBe('img');
    expect(named.getAttribute('aria-label')).toBe('エラー');
  });
});

describe('TextField', () => {
  it('has a visible label tied to the input', () => {
    const root = ssr(<TextField label="配信タイトル" name="title" />);
    const input = root.querySelector('input')!;
    const label = root.querySelector('label')!;
    expect(label.getAttribute('for')).toBe(input.id);
    expect(label.textContent).toBe('配信タイトル');
    expect(input.hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows 必須 as text and sets aria-required', () => {
    const root = ssr(<TextField label="配信タイトル" name="title" required />);
    expect(root.querySelector('label')!.textContent).toContain('必須');
    expect(root.querySelector('input')!.getAttribute('aria-required')).toBe('true');
  });

  it('links the hint and the error with aria-describedby and marks it invalid', () => {
    const root = ssr(<TextField label="予約日時" name="at" hint="JST で入力" error="予約日時を入力してください。" />);
    const input = root.querySelector('input')!;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(describedText(root, input)).toEqual(['JST で入力', '予約日時を入力してください。']);
  });

  it('works the same for Textarea and Select', () => {
    const t = ssr(<Textarea label="本文" name="body" error="本文を入力してください。" />);
    const area = t.querySelector('textarea')!;
    expect(t.querySelector('label')!.getAttribute('for')).toBe(area.id);
    expect(describedText(t, area)).toEqual(['本文を入力してください。']);

    const s = ssr(
      <Select
        label="タグ"
        name="tag"
        placeholder="選択してください"
        options={[{ value: 'a', label: '既存顧客' }]}
        required
      />,
    );
    const select = s.querySelector('select')!;
    expect(s.querySelector('label')!.getAttribute('for')).toBe(select.id);
    expect(select.getAttribute('aria-required')).toBe('true');
    expect(select.querySelectorAll('option')[0]!.getAttribute('value')).toBe('');
  });
});

describe('Checkbox and RadioGroup', () => {
  it('labels a checkbox and links its error', () => {
    const root = ssr(<Checkbox label="利用規約に同意する" name="agree" error="同意が必要です。" />);
    const input = root.querySelector('input')!;
    expect(input.getAttribute('type')).toBe('checkbox');
    expect(root.querySelector('label')!.getAttribute('for')).toBe(input.id);
    expect(describedText(root, input)).toEqual(['同意が必要です。']);
  });

  it('groups radios in a fieldset with a legend, role radiogroup and aria-required', () => {
    const root = ssr(
      <RadioGroup
        label="配信対象"
        name="target"
        required
        defaultValue="all"
        options={[
          { value: 'all', label: '全員' },
          { value: 'tag', label: 'タグで絞り込み' },
        ]}
      />,
    );
    const fieldset = root.querySelector('fieldset')!;
    expect(fieldset.getAttribute('role')).toBe('radiogroup');
    expect(fieldset.getAttribute('aria-required')).toBe('true');
    expect(fieldset.querySelector('legend')!.textContent).toBe('配信対象必須');
    const radios = root.querySelectorAll('input[type=radio]');
    expect(radios).toHaveLength(2);
    radios.forEach((r) => {
      expect(r.getAttribute('name')).toBe('target');
      expect(root.querySelector(`label[for="${r.id}"]`)).not.toBeNull();
    });
    expect((radios[0] as HTMLInputElement).hasAttribute('checked')).toBe(true);
  });
});

describe('DataTable', () => {
  type Row = { id: string; name: string; count: number };
  const rows: Row[] = [
    { id: '1', name: 'A', count: 2 },
    { id: '2', name: 'B', count: 1 },
  ];
  const columns = [
    { key: 'name', header: '名前', sortable: true, rowHeader: true },
    { key: 'count', header: '件数', sortable: true, align: 'end' as const },
    { key: 'note', header: '備考', cell: () => '—' },
  ];

  it('has a caption that also names the scroll region', () => {
    const root = ssr(<DataTable caption="友だちの一覧" columns={columns} rows={rows} rowKey={(r) => r.id} />);
    const region = root.querySelector('[role=region]')!;
    const caption = root.querySelector('caption')!;
    expect(caption.textContent).toBe('友だちの一覧');
    expect(region.getAttribute('aria-labelledby')).toBe(caption.id);
    expect(region.getAttribute('tabindex')).toBe('0');
  });

  it('uses column headers, row headers and aria-sort', () => {
    const root = ssr(
      <DataTable
        caption="友だち"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        sort={{ key: 'count', direction: 'descending' }}
        onSortChange={() => {}}
      />,
    );
    const headers = root.querySelectorAll('thead th');
    headers.forEach((th) => expect(th.getAttribute('scope')).toBe('col'));
    expect(headers[0]!.getAttribute('aria-sort')).toBe('none');
    expect(headers[1]!.getAttribute('aria-sort')).toBe('descending');
    expect(headers[2]!.hasAttribute('aria-sort')).toBe(false);
    expect(headers[1]!.querySelector('button')!.textContent).toContain('降順で並べ替え中');
    expect(root.querySelectorAll('tbody th[scope=row]')).toHaveLength(2);
  });

  it('renders sort links when sortHref is given', () => {
    const root = ssr(
      <DataTable
        caption="友だち"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        sort={{ key: 'name', direction: 'ascending' }}
        sortHref={(k, d) => `/admin/friends?sort=${k}&dir=${d}` as Href}
      />,
    );
    expect(root.querySelector('thead th a')!.getAttribute('href')).toBe('/admin/friends?sort=name&dir=descending');
  });

  it('shows one empty row spanning all columns', () => {
    const root = ssr(
      <DataTable caption="友だち" columns={columns} rows={[]} rowKey={(r) => r.id} empty="友だちが見つかりません" />,
    );
    const td = root.querySelector('tbody td')!;
    expect(td.getAttribute('colspan')).toBe('3');
    expect(td.textContent).toBe('友だちが見つかりません');
  });
});

describe('Pagination', () => {
  it('is a labelled nav with the current page marked', () => {
    const root = ssr(<Pagination page={3} totalPages={10} hrefFor={(p) => `/admin/friends?page=${p}` as Href} />);
    const nav = root.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('ページ送り');
    const current = root.querySelectorAll('[aria-current=page]');
    expect(current).toHaveLength(1);
    expect(current[0]!.textContent).toBe('ページ3');
    expect(root.querySelector('a[rel=prev]')!.getAttribute('href')).toBe('/admin/friends?page=2');
    expect(root.querySelector('a[rel=next]')!.getAttribute('href')).toBe('/admin/friends?page=4');
  });

  it('disables 前へ on the first page and 次へ on the last', () => {
    const first = ssr(<Pagination page={1} totalPages={2} hrefFor={(p) => `/x?page=${p}` as Href} />);
    expect(first.querySelector('a[rel=prev]')).toBeNull();
    expect(first.querySelector('[aria-disabled=true]')!.textContent).toContain('前へ');
    const last = ssr(<Pagination page={2} totalPages={2} hrefFor={(p) => `/x?page=${p}` as Href} />);
    expect(last.querySelector('a[rel=next]')).toBeNull();
  });

  it('collapses far pages into gaps', () => {
    const items = pageItems(6, 20).map((i) => (i.type === 'gap' ? '…' : i.page));
    expect(items).toEqual([1, '…', 4, 5, 6, 7, 8, '…', 20]);
  });
});

describe('Notification and StatusBadge', () => {
  it('announces errors with role=alert and others with role=status', () => {
    expect(ssr(<Notification type="error" title="失敗" />).firstElementChild!.getAttribute('role')).toBe('alert');
    expect(ssr(<Notification type="success" title="完了" />).firstElementChild!.getAttribute('role')).toBe('status');
    expect(ssr(<Notification type="info" title="案内" announce="none" />).firstElementChild!.hasAttribute('role')).toBe(
      false,
    );
  });

  it('names the type in text, not only by color', () => {
    const root = ssr(<Notification type="warning" title="上限が近づいています" />);
    expect(root.querySelector('h2')!.textContent).toBe('注意：上限が近づいています');
  });

  it('writes the status as text next to a hidden icon', () => {
    const badge = ssr(<StatusBadge tone="danger">要確認</StatusBadge>).firstElementChild!;
    expect(badge.textContent).toBe('要確認');
    expect(badge.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Empty, loading and error states', () => {
  it('uses a heading for empty states', () => {
    const root = ssr(<EmptyState title="配信がありません" description="最初の配信を作りましょう。" />);
    expect(root.querySelector('h2')!.textContent).toBe('配信がありません');
  });

  it('puts loading in a polite live region with text', () => {
    const el = ssr(<LoadingState label="友だちを読み込み中" />).firstElementChild!;
    expect(el.getAttribute('role')).toBe('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.textContent).toContain('友だちを読み込み中');
    const skeleton = ssr(<LoadingState label="読み込み中" skeletonLines={3} />).firstElementChild!;
    expect(skeleton.textContent).toBe('読み込み中');
  });

  it('announces failures with role=alert', () => {
    const el = ssr(<ErrorState title="読み込めませんでした" />).firstElementChild!;
    expect(el.getAttribute('role')).toBe('alert');
    expect(el.querySelector('h2')!.textContent).toBe('エラー：読み込めませんでした');
  });
});

describe('PageHeader, StatCard, SkipLink', () => {
  it('renders exactly one h1 and breadcrumbs with the current page', () => {
    const root = ssr(
      <PageHeader
        title="友だちリスト"
        description="友だちの検索や、詳細情報の確認ができます。"
        breadcrumbs={[{ label: '友だち管理', href: '/admin/friends' as Href }, { label: '友だちリスト' }]}
      />,
    );
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    const nav = root.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('現在位置');
    expect(nav.querySelector('ol')).not.toBeNull();
    expect(nav.querySelector('[aria-current=page]')!.textContent).toBe('友だちリスト');
  });

  it('pairs the stat label and value as dt/dd and flags alerts in text', () => {
    const root = ssr(<StatCard label="配信クォータ 残り" value="18,000" unit="通" alert />);
    expect(root.querySelector('dt')!.textContent).toBe('配信クォータ 残り');
    expect(root.querySelector('dd')!.textContent).toBe('18,000通要確認');
  });

  it('skips to #main', () => {
    const a = ssr(<SkipLink />).querySelector('a')!;
    expect(a.getAttribute('href')).toBe('#main');
    expect(a.textContent).toBe('本文へ移動');
  });
});
