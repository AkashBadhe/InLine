import { Document } from 'mongodb';
import { DataSource } from '../database/odm';
import { zonedDayEnd, zonedDayStart } from '../common/util/business-date';

export interface RangeFilter {
  from: string; // YYYY-MM-DD in tenant timezone
  to: string;
  timezone: string;
  queueId?: string;
  branchId?: string;
}

export interface SummaryRow {
  groupId: string | null;
  joined: number;
  served: number;
  avgWaitMin: number | null;
  avgServiceMin: number | null;
  abandoned: number;
  noShows: number;
}

const MIN = 60_000;

/** $match for the range; boundaries are local midnights in the tenant timezone. tenantId is always first. */
function match(tenantId: string, f: RangeFilter): Document {
  const m: Document = {
    tenantId,
    joinedAt: { $gte: zonedDayStart(f.from, f.timezone), $lt: zonedDayEnd(f.to, f.timezone) },
  };
  if (f.queueId) m.queueId = f.queueId;
  if (f.branchId) m.branchId = f.branchId;
  return m;
}

const served = { $eq: ['$status', 'served'] };
const countIf = (cond: Document) => ({ $sum: { $cond: [cond, 1, 0] } });
/** $avg skips nulls, so this mirrors SQL avg(...) FILTER (WHERE cond). */
const avgMinutesIf = (cond: Document, end: string, start: string) => ({
  $avg: { $cond: [cond, { $divide: [{ $subtract: [end, start] }, MIN] }, null] },
});
const waitAvg = avgMinutesIf({ $and: [served, { $ne: ['$calledAt', null] }] }, '$calledAt', '$joinedAt');

export async function summary(ds: DataSource, tenantId: string, f: RangeFilter, groupBy?: 'queue' | 'branch'): Promise<SummaryRow[]> {
  const groupKey = groupBy === 'queue' ? '$queueId' : groupBy === 'branch' ? '$branchId' : null;
  const rows = await ds
    .collection('queue_entry')
    .aggregate([
      { $match: match(tenantId, f) },
      {
        $group: {
          _id: groupKey,
          joined: { $sum: 1 },
          served: countIf(served),
          avgWaitMin: waitAvg,
          avgServiceMin: avgMinutesIf({ $and: [served, { $ne: ['$startedAt', null] }] }, '$completedAt', '$startedAt'),
          abandoned: countIf({ $and: [{ $eq: ['$status', 'cancelled'] }, { $eq: ['$callCount', 0] }] }),
          noShows: countIf({ $ne: [{ $ifNull: ['$noShowAt', null] }, null] }),
        },
      },
    ])
    .toArray();
  return rows.map((r) => ({
    groupId: r._id ?? null,
    joined: r.joined,
    served: r.served,
    avgWaitMin: r.avgWaitMin ?? null,
    avgServiceMin: r.avgServiceMin ?? null,
    abandoned: r.abandoned,
    noShows: r.noShows,
  }));
}

export async function hourly(ds: DataSource, tenantId: string, f: RangeFilter) {
  const rows = await ds
    .collection('queue_entry')
    .aggregate([
      { $match: match(tenantId, f) },
      { $group: { _id: { $hour: { date: '$joinedAt', timezone: f.timezone } }, joined: { $sum: 1 }, avgWaitMin: waitAvg } },
    ])
    .toArray();
  return rows.map((r) => ({ hour: r._id as number, joined: r.joined as number, avgWaitMin: (r.avgWaitMin ?? null) as number | null }));
}

export async function daily(ds: DataSource, tenantId: string, f: RangeFilter) {
  const rows = await ds
    .collection('queue_entry')
    .aggregate([
      { $match: match(tenantId, f) },
      {
        $group: {
          _id: { $dateToString: { date: '$joinedAt', format: '%Y-%m-%d', timezone: f.timezone } },
          joined: { $sum: 1 },
          served: countIf(served),
          avgWaitMin: waitAvg,
        },
      },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  return rows.map((r) => ({
    day: r._id as string,
    joined: r.joined as number,
    served: r.served as number,
    avgWaitMin: (r.avgWaitMin ?? null) as number | null,
  }));
}
