import { In, IsNull, Not, toFilter, toSort, uuidv7 } from './odm';
import { isUuid } from '../common/tenancy/tenant-scoped.repository';

describe('uuidv7', () => {
  it('produces valid version-7 UUIDs', () => {
    const id = uuidv7();
    expect(isUuid(id)).toBe(true);
    expect(id[14]).toBe('7'); // version nibble
    expect(['8', '9', 'a', 'b']).toContain(id[19]); // RFC variant
  });

  it('is strictly increasing in creation order, also within one millisecond', () => {
    const ids = Array.from({ length: 5000 }, () => uuidv7());
    const sorted = [...ids].sort();
    expect(sorted).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('toFilter / toSort', () => {
  it('maps id to _id and translates operators', () => {
    expect(toFilter({ id: 'a', status: In(['x', 'y']), archivedAt: IsNull(), name: Not('z') } as any)).toEqual({
      _id: 'a',
      status: { $in: ['x', 'y'] },
      archivedAt: null,
      name: { $not: { $eq: 'z' } },
    });
  });

  it('ignores undefined conditions like TypeORM and ORs arrays', () => {
    expect(toFilter({ a: 1, b: undefined } as any)).toEqual({ a: 1 });
    expect(toFilter([{ a: 1 }, { b: 2 }] as any)).toEqual({ $or: [{ a: 1 }, { b: 2 }] });
  });

  it('translates ASC/DESC', () => {
    expect(toSort({ createdAt: 'ASC', id: 'DESC' } as any)).toEqual({ createdAt: 1, _id: -1 });
  });
});
