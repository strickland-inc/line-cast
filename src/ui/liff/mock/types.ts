export interface MockScenario {
  flags: ReadonlySet<string>;
  has(flag: string): boolean;
}

export interface MockRequest {
  method: string;
  url: URL;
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
  path: RegExp;
  handle(req: MockRequest): MockReply | Promise<MockReply>;
  neverFail?: boolean;
}

export function ok(data: unknown, status = 200): MockReply {
  return { status, body: { success: true, data } };
}

export function fail(status: number, error: string): MockReply {
  return { status, body: { success: false, error } };
}
