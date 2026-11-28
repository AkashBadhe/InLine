import { DataSource } from 'typeorm';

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

/** Range boundaries are computed in the tenant timezone. All functions take tenantId first. */
function where(tenantId: string, f: RangeFilter): { sql: string; params: any[] } {
  const params: any[] = [tenantId, f.from, f.timezone, f.to];
  let sql = `e.joined_at >= ($2::date)::timestamp AT TIME ZONE $3
    AND e.joined_at < (($4::date) + 1)::timestamp AT TIME ZONE $3`;
  if (f.queueId) {
    params.push(f.queueId);
    sql += ` AND e.queue_id = $${params.length}`;
  }
  if (f.branchId) {
    params.push(f.branchId);
    sql += ` AND e.branch_id = $${params.length}`;
  }
  return { sql, params };
}

export async function summary(
  ds: DataSource,
  tenantId: string,
  f: RangeFilter,
  groupBy?: 'queue' | 'branch',
): Promise<SummaryRow[]> {
  const w = where(tenantId, f);
  const groupCol = groupBy === 'queue' ? 'e.queue_id' : groupBy === 'branch' ? 'e.branch_id' : null;
  const rows = await ds.query(
    `SELECT ${groupCol ? `${groupCol} AS group_id,` : 'NULL::uuid AS group_id,'}
            count(*)::int AS joined,
            (count(*) FILTER (WHERE e.status = 'served'))::int AS served,
            (avg(extract(epoch FROM e.called_at - e.joined_at) / 60) FILTER (WHERE e.status = 'served' AND e.called_at IS NOT NULL))::float AS avg_wait_min,
            (avg(extract(epoch FROM e.completed_at - e.started_at) / 60) FILTER (WHERE e.status = 'served' AND e.started_at IS NOT NULL))::float AS avg_service_min,
            (count(*) FILTER (WHERE e.status = 'cancelled' AND e.call_count = 0))::int AS abandoned,
            (count(*) FILTER (WHERE e.no_show_at IS NOT NULL))::int AS no_shows
       FROM queue_entry e
      WHERE e.tenant_id = $1 AND ${w.sql}
      ${groupCol ? `GROUP BY ${groupCol}` : ''}`,
    w.params,
  );
  return rows.map((r: any) => ({
    groupId: r.group_id,
    joined: r.joined,
    served: r.served,
    avgWaitMin: r.avg_wait_min,
    avgServiceMin: r.avg_service_min,
    abandoned: r.abandoned,
    noShows: r.no_shows,
  }));
}

export async function hourly(ds: DataSource, tenantId: string, f: RangeFilter) {
  const w = where(tenantId, f);
  const rows = await ds.query(
    `SELECT extract(hour FROM e.joined_at AT TIME ZONE $3)::int AS hour,
            count(*)::int AS joined,
            (avg(extract(epoch FROM e.called_at - e.joined_at) / 60) FILTER (WHERE e.status = 'served' AND e.called_at IS NOT NULL))::float AS avg_wait_min
       FROM queue_entry e
      WHERE e.tenant_id = $1 AND ${w.sql}
      GROUP BY 1`,
    w.params,
  );
  return rows.map((r: any) => ({ hour: r.hour as number, joined: r.joined as number, avgWaitMin: r.avg_wait_min as number | null }));
}

export async function daily(ds: DataSource, tenantId: string, f: RangeFilter) {
  const w = where(tenantId, f);
  const rows = await ds.query(
    `SELECT to_char((e.joined_at AT TIME ZONE $3)::date, 'YYYY-MM-DD') AS day,
            count(*)::int AS joined,
            (count(*) FILTER (WHERE e.status = 'served'))::int AS served,
            (avg(extract(epoch FROM e.called_at - e.joined_at) / 60) FILTER (WHERE e.status = 'served' AND e.called_at IS NOT NULL))::float AS avg_wait_min
       FROM queue_entry e
      WHERE e.tenant_id = $1 AND ${w.sql}
      GROUP BY 1 ORDER BY 1`,
    w.params,
  );
  return rows.map((r: any) => ({ day: r.day as string, joined: r.joined as number, served: r.served as number, avgWaitMin: r.avg_wait_min as number | null }));
}
