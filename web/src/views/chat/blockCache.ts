/** Small LRU map: the oldest entry goes when the limit is reached; a hit counts as fresh use. */
export class Lru<V> {
  private map = new Map<string, V>();
  constructor(readonly limit: number) {}

  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  set(key: string, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.limit) this.map.delete(this.map.keys().next().value as string);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

/**
 * Renders the blocks of a text through `cache`: a block whose source (and link definitions) did not change is
 * not parsed, highlighted and sanitized again — while a message streams in, only its last block is new.
 */
export function renderCached<T extends { raw: string }>(
  blocks: T[],
  links: Record<string, unknown>,
  cache: Lru<string>,
  render: (block: T) => string,
): string[] {
  const linkKey = Object.keys(links).length ? '\u0000' + JSON.stringify(links) : '';
  return blocks.map((b) => {
    const key = b.raw + linkKey;
    let html = cache.get(key);
    if (html === undefined) {
      html = render(b);
      cache.set(key, html);
    }
    return html;
  });
}
