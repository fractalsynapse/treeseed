import { createHmac, timingSafeEqual } from 'node:crypto';

export type PagePosition = { title: string; id: string };

export function listCursor<Position extends object = PagePosition>(secret: string, scope: string,
  invalid: () => Error = () => new Error('This page link does not match the current filters.')) {
  const sign = (encoded: string) => createHmac('sha256', secret).update(scope).update('\0').update(encoded).digest('base64url');

  return {
    encode(position: Position) {
      const encoded = Buffer.from(JSON.stringify(position)).toString('base64url');
      return `${encoded}.${sign(encoded)}`;
    },
    decode(cursor: string): Position {
      const [encoded, signed, ...extra] = cursor.split('.');
      const left = Buffer.from(sign(encoded ?? ''));
      const right = Buffer.from(signed ?? '');
      if (extra.length || left.length !== right.length || !timingSafeEqual(left, right)) throw invalid();
      return JSON.parse(Buffer.from(encoded!, 'base64url').toString('utf8')) as Position;
    },
  };
}

export function keysetPage<Item, Position extends object>(items: readonly Item[], options: {
  position(item: Item): Position; compare(left: Position, right: Position): number; limit: number; after?: Position;
  encode(position: Position): string;
}) {
  const { position, compare, after, limit, encode } = options;
  const rows = items.map(item => ({ item, position: position(item) }))
    .sort((left, right) => compare(left.position, right.position))
    .filter(row => !after || compare(row.position, after) > 0)
    .slice(0, limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { items: page.map(row => row.item), nextCursor: last && rows.length > limit ? encode(last.position) : null };
}

export const titlePositionOrder = (left: PagePosition, right: PagePosition) =>
  left.title.localeCompare(right.title, 'en') || left.id.localeCompare(right.id, 'en');

export function matchesQuery(query: string | undefined, text: string, locale?: string) {
  const normalized = (value: string) => locale ? value.toLocaleLowerCase(locale) : value.toLowerCase();
  return !query || normalized(text).includes(normalized(query));
}
