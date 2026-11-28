// 名前検索、「1時間以上のみ」、アカウントの絞り込み。条件は URL の query に入れ、loader が絞って返す。
// チェックとアカウントは選んだらすぐ、名前は Enter か「絞り込む」で反映する（JS が無くても GET のフォームとして動く）。
import { useRouter } from '@void/react';
import { useRef, useState, type FormEvent } from 'react';
import type { Href } from 'void/routes';
import { Button, LinkButton } from '../Button';
import { Checkbox, Select, TextField } from '../form';
import { inboxHref, type InboxFilters } from './inboxQuery';

export interface InboxFilterBarProps {
  filters: InboxFilters;
  accounts: Array<{ id: string; name: string }>;
}

export function InboxFilterBar({ filters, accounts }: InboxFilterBarProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [q, setQ] = useState(filters.q);
  const [longWaitOnly, setLongWaitOnly] = useState(filters.longWaitOnly);
  const [account, setAccount] = useState(filters.account);
  const active = Boolean(filters.q || filters.longWaitOnly || filters.account);

  const go = (next: Partial<InboxFilters>) => {
    void router.visit(inboxHref({ q, longWaitOnly, account, ...next }) as Href, { preserveScroll: true });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    go({});
  };

  return (
    <form ref={formRef} className="lc-inbox-filters" role="search" aria-label="未対応の絞り込み" method="get" action="/admin/notifications" onSubmit={submit}>
      <TextField label="名前で探す" name="q" type="search" value={q} onChange={(e) => setQ(e.target.value)} hint="表示名の一部を入力します" autoComplete="off" />
      <Select
        label="LINE アカウント"
        name="account"
        value={account}
        onChange={(e) => {
          setAccount(e.target.value);
          go({ account: e.target.value });
        }}
        placeholder="すべてのアカウント"
        options={accounts.map((a) => ({ value: a.id, label: a.name }))}
      />
      <div className="lc-inbox-filters__check">
        <Checkbox
          label="1時間以上待っている人だけ"
          name="long"
          value="1"
          checked={longWaitOnly}
          onChange={(e) => {
            setLongWaitOnly(e.target.checked);
            go({ longWaitOnly: e.target.checked });
          }}
        />
      </div>
      <div className="lc-inbox-filters__actions">
        <Button type="submit" variant="secondary" icon="search">
          絞り込む
        </Button>
        {active && (
          <LinkButton href={'/admin/notifications' as Href} variant="tertiary">
            条件をクリア
          </LinkButton>
        )}
      </div>
    </form>
  );
}
