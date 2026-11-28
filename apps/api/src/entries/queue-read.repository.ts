import { Injectable } from '@nestjs/common';
import { Document } from 'mongodb';
import { DataSource, EntityManager } from '../database/odm';
import { zonedDayStart } from '../common/util/business-date';

export interface ObservedRow {
  serviceId: string | null;
  avgMinutes: number;
  sampleCount: number;
}

export interface TodayStats {
  servedToday: number;
  avgWaitTodayMin: number | null;
  avgServiceTodayMin: number | null;
}

const MIN = 60_000;

/** Read-side aggregations (tenantId in every $match). */
@Injectable()
export class QueueReadRepository {
  constructor(private readonly ds: DataSource) {}

  private servedSince(tenantId: string, queueId: string, since: Date): Document {
    return {
      tenantId,
      queueId,
      status: 'served',
      startedAt: { $ne: null },
      completedAt: { $ne: null, $gte: since },
    };
  }

  /** Average of completedAt - startedAt over the last 50 served in the window, per service. */
  async observedByService(tenantId: string, queueId: string, since: Date, manager?: EntityManager): Promise<ObservedRow[]> {
    const m = manager ?? this.ds.manager;
    const rows = await m
      .collection('queue_entry')
      .aggregate(
        [
          { $match: this.servedSince(tenantId, queueId, since) },
          { $sort: { completedAt: -1 } },
          { $group: { _id: '$serviceId', minutes: { $push: { $divide: [{ $subtract: ['$completedAt', '$startedAt'] }, MIN] } } } },
          { $project: { last: { $slice: ['$minutes', 50] } } },
          { $project: { avgMinutes: { $avg: '$last' }, sampleCount: { $size: '$last' } } },
        ],
        m.opts,
      )
      .toArray();
    return rows.map((r) => ({ serviceId: r._id ?? null, avgMinutes: r.avgMinutes, sampleCount: r.sampleCount }));
  }

  /** Same, across all services (the '*' stat). */
  async observedOverall(tenantId: string, queueId: string, since: Date, manager?: EntityManager): Promise<ObservedRow | null> {
    const m = manager ?? this.ds.manager;
    const rows = await m
      .collection('queue_entry')
      .aggregate(
        [
          { $match: this.servedSince(tenantId, queueId, since) },
          { $sort: { completedAt: -1 } },
          { $limit: 50 },
          {
            $group: {
              _id: null,
              avgMinutes: { $avg: { $divide: [{ $subtract: ['$completedAt', '$startedAt'] }, MIN] } },
              sampleCount: { $sum: 1 },
            },
          },
        ],
        m.opts,
      )
      .toArray();
    const r = rows[0];
    if (!r || !r.sampleCount) return null;
    return { serviceId: null, avgMinutes: r.avgMinutes, sampleCount: r.sampleCount };
  }

  /** "Today" starts at local midnight in the tenant timezone. */
  async todayStats(tenantId: string, queueId: string, businessDate: string, timezone: string): Promise<TodayStats> {
    const rows = await this.ds
      .collection('queue_entry')
      .aggregate([
        { $match: { tenantId, queueId, status: 'served', completedAt: { $gte: zonedDayStart(businessDate, timezone) } } },
        {
          $group: {
            _id: null,
            served: { $sum: 1 },
            // $avg ignores nulls, which mirrors the SQL FILTER (WHERE ... IS NOT NULL)
            avgWait: { $avg: { $cond: [{ $ne: ['$calledAt', null] }, { $divide: [{ $subtract: ['$calledAt', '$joinedAt'] }, MIN] }, null] } },
            avgService: {
              $avg: { $cond: [{ $ne: ['$startedAt', null] }, { $divide: [{ $subtract: ['$completedAt', '$startedAt'] }, MIN] }, null] },
            },
          },
        },
      ])
      .toArray();
    const r = rows[0];
    return {
      servedToday: r?.served ?? 0,
      avgWaitTodayMin: r?.avgWait ?? null,
      avgServiceTodayMin: r?.avgService ?? null,
    };
  }
}
