// /admin/broadcasts（一覧）と /admin/broadcasts?id=（詳細）。同じルートで描き分ける。
import '../../../src/styles/pages/delivery.css';
import { BroadcastDetail } from '../../../src/ui/delivery/broadcasts/BroadcastDetail';
import { BroadcastList } from '../../../src/ui/delivery/broadcasts/BroadcastList';
import type { Props } from './index.server';

export default function BroadcastsPage(props: Props) {
  return props.kind === 'detail' ? <BroadcastDetail {...props} /> : <BroadcastList {...props} />;
}
