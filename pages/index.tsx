// LIFF の入口。中身は src/ui/liff/LiffApp.tsx
import { LiffApp } from '../src/ui/liff/LiffApp';
import type { Props } from './index.server';

export const layout = 'liff';

export default function LiffIndex({ defaultLiffId, calendarConnectionId, devMock }: Props) {
  return <LiffApp defaultLiffId={defaultLiffId} calendarConnectionId={calendarConnectionId} devMock={devMock} />;
}
