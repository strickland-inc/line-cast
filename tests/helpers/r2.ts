// R2 バケット（本番のバインディング名は IMAGES）の、メモリ上の代わり。使う範囲だけを持つ。
interface StoredObject {
  key: string;
  data: Uint8Array;
  httpMetadata: { contentType?: string; cacheControl?: string };
  customMetadata: Record<string, string>;
  uploaded: Date;
}

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (value === null || value === undefined) return new Uint8Array();
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  if (value instanceof ReadableStream) return new Uint8Array(await new Response(value).arrayBuffer());
  throw new TypeError('unsupported R2 value');
}

function view(obj: StoredObject) {
  return {
    key: obj.key,
    size: obj.data.byteLength,
    uploaded: obj.uploaded,
    httpMetadata: obj.httpMetadata,
    customMetadata: obj.customMetadata,
    httpEtag: `"${obj.key}"`,
    etag: obj.key,
    writeHttpMetadata(headers: Headers) {
      if (obj.httpMetadata.contentType) headers.set('content-type', obj.httpMetadata.contentType);
      if (obj.httpMetadata.cacheControl) headers.set('cache-control', obj.httpMetadata.cacheControl);
    },
  };
}

export class MemoryR2Bucket {
  readonly objects = new Map<string, StoredObject>();

  async put(
    key: string,
    value: unknown,
    options: { httpMetadata?: StoredObject['httpMetadata']; customMetadata?: Record<string, string> } = {},
  ) {
    const obj: StoredObject = {
      key,
      data: await toBytes(value),
      httpMetadata: options.httpMetadata ?? {},
      customMetadata: options.customMetadata ?? {},
      uploaded: new Date(),
    };
    this.objects.set(key, obj);
    return view(obj);
  }

  async head(key: string) {
    const obj = this.objects.get(key);
    return obj ? view(obj) : null;
  }

  async get(key: string) {
    const obj = this.objects.get(key);
    if (!obj) return null;
    const bytes = obj.data;
    return {
      ...view(obj),
      get body() {
        return new Response(bytes as BodyInit).body!;
      },
      bodyUsed: false,
      arrayBuffer: async () => bytes.slice().buffer,
      text: async () => new TextDecoder().decode(bytes),
      json: async () => JSON.parse(new TextDecoder().decode(bytes)),
      blob: async () => new Blob([bytes as BlobPart]),
    };
  }

  async delete(keys: string | string[]) {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
  }

  async list(options: { prefix?: string; limit?: number } = {}) {
    const objects = [...this.objects.values()]
      .filter((o) => !options.prefix || o.key.startsWith(options.prefix))
      .sort((a, b) => a.key.localeCompare(b.key))
      .slice(0, options.limit ?? 1000)
      .map(view);
    return { objects, truncated: false, delimitedPrefixes: [] as string[] };
  }
}
