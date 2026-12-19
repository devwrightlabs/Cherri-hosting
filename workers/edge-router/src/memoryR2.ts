/** In-memory R2 stand-in for Worker unit tests. */
export class MemoryR2Bucket {
  private readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  async put(
    key: string,
    value: string | Buffer | ArrayBuffer,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<void> {
    const body =
      typeof value === 'string'
        ? Buffer.from(value)
        : Buffer.isBuffer(value)
          ? value
          : Buffer.from(value);
    this.objects.set(key, {
      body,
      contentType: options?.httpMetadata?.contentType || 'application/octet-stream',
    });
  }

  async get(key: string): Promise<MemoryR2Object | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    return new MemoryR2Object(key, found.body, found.contentType);
  }
}

class MemoryR2Object {
  readonly httpEtag = '"test"';
  constructor(
    readonly key: string,
    private readonly bytes: Buffer,
    private readonly contentType: string,
  ) {}

  get body(): ReadableStream {
    return new Response(this.bytes).body as ReadableStream;
  }

  async json<T>(): Promise<T> {
    return JSON.parse(this.bytes.toString('utf8')) as T;
  }

  async text(): Promise<string> {
    return this.bytes.toString('utf8');
  }

  writeHttpMetadata(headers: Headers): void {
    headers.set('content-type', this.contentType);
  }
}
