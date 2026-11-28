import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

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

/** Read-side SQL (tenant_id in every statement). */
@Injectable()
export class QueueReadRepository {
  constructor(private readonly ds: DataSource) {}

  /** Average of completed_at - started_at over the last 50 served in the last 14 days, per service. */
  async observedByService(tenantId: string, queueId: string, since: Date, manager?: EntityManager): Promise<ObservedRow[]> {
    const m = manager ?? this.ds.manager;
    const rows = await m.query(
      `SELECT service_id, avg(minutes)::float AS avg_minutes, count(*)::int AS sample_count FROM (
         SELECT service_id,
                extract(epoch FROM completed_at - started_at) / 60 AS minutes,
                row_number() OVER (PARTITION BY service_id ORDER BY completed_at DESC) AS rn
           FROM queue_entry
          WHERE tenant_id = $1 AND queue_id = $2 AND status = 'served'
            AND started_at IS NOT NULL AND completed_at IS NOT NULL AND completed_at >= $3
       ) s WHERE rn <= 50 GROUP BY service_id`,
      [tenantId, queueId, since],
    );
    return rows.map((r: any) => ({ serviceId: r.service_id, avgMinutes: r.avg_minutes, sampleCount: r.sample_count }));
  }

  /** Same, across all services (the '*' stat). */
  async observedOverall(tenantId: string, queueId: string, since: Date, manager?: EntityManager): Promise<ObservedRow | null> {
    const m = manager ?? this.ds.manager;
    const rows = await m.query(
      `SELECT avg(minutes)::float AS avg_minutes, count(*)::int AS sample_count FROM (
         SELECT extract(epoch FROM completed_at - started_at) / 60 AS minutes
           FROM queue_entry
          WHERE tenant_id = $1 AND queue_id = $2 AND status = 'served'
            AND started_at IS NOT NULL AND completed_at IS NOT NULL AND completed_at >= $3
          ORDER BY completed_at DESC LIMIT 50
       ) s`,
      [tenantId, queueId, since],
    );
    const r = rows[0];
    if (!r || !r.sample_count) return null;
    return { serviceId: null, avgMinutes: r.avg_minutes, sampleCount: r.sample_count };
  }

  /** "Today" boundaries are computed in the tenant timezone. */
  async todayStats(tenantId: string, queueId: string, businessDate: string, timezone: string): Promise<TodayStats> {
    const rows = await this.ds.query(
      `SELECT count(*)::int AS served,
              avg(extract(epoch FROM called_at - joined_at) / 60) FILTER (WHERE called_at IS NOT NULL)::float AS avg_wait,
              avg(extract(epoch FROM completed_at - started_at) / 60) FILTER (WHERE started_at IS NOT NULL)::float AS avg_service
         FROM queue_entry
        WHERE tenant_id = $1 AND queue_id = $2 AND status = 'served'
          AND completed_at >= ($3::date)::timestamp AT TIME ZONE $4`,
      [tenantId, queueId, businessDate, timezone],
    );
    const r = rows[0];
    return {
      servedToday: r?.served ?? 0,
      avgWaitTodayMin: r?.avg_wait ?? null,
      avgServiceTodayMin: r?.avg_service ?? null,
    };
  }
}
