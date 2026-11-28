// 開発用の偽の API の型。画面ごとの fixtures/<画面>.ts が MockRoute の配列を export する。
// 本番の build には入らない（LiffApp が import.meta.env.DEV のときだけ mock/ を読む）。

/** `?liffMock=` に並べた印。例 `?liffMock=1`、`?liffMock=stranger,empty` */
export interface MockScenario {
  /** 何かの印がある（`1` を含む） */
  flags: ReadonlySet<string>;
  has(flag: string): boolean;
}

export interface MockRequest {
  method: string;
  url: URL;
  /** JSON の本文（読めなければ null） */
  body: unknown;
  headers: Headers;
  scenario: MockScenario;
}

export interface MockReply {
  status?: number;
  body: unknown;
}

export interface MockRoute {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** パス（query を除く）に当てる */
  path: RegExp;
  handle(req: MockRequest): MockReply | Promise<MockReply>;
  /** `?liffMock=fail` で 500 にしない（起動に要る config・link など） */
  neverFail?: boolean;
}

export function ok(data: unknown, status = 200): MockReply {
  return { status, body: { success: true, data } };
}

export function fail(status: number, error: string): MockReply {
  return { status, body: { success: false, error } };
}
