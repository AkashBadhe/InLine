import { MigrationInterface, QueryRunner } from 'typeorm';
import { revokeApiRoles } from '../revoke-api-roles';

export class NotificationsAndJobs1700000000003 implements MigrationInterface {
  name = 'NotificationsAndJobs1700000000003';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
CREATE TABLE push_subscription (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  entry_id uuid NOT NULL,
  endpoint text NOT NULL,
  p256dh varchar(128) NOT NULL,
  auth varchar(64) NOT NULL,
  token_enc text NOT NULL,
  user_agent varchar(255),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "FK_push_entry" FOREIGN KEY (tenant_id, entry_id) REFERENCES queue_entry (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT "UQ_push_entry_endpoint" UNIQUE (entry_id, endpoint)
)`);
    await q.query(`CREATE INDEX "IDX_push_entry" ON push_subscription (tenant_id, entry_id)`);

    await q.query(`
CREATE TABLE notification (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  entry_id uuid NOT NULL,
  type varchar(12) NOT NULL,
  channel varchar(32) NOT NULL,
  sequence int NOT NULL DEFAULT 0,
  status varchar(8) NOT NULL DEFAULT 'pending',
  attempts int NOT NULL DEFAULT 0,
  last_error varchar(500),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "FK_notification_entry" FOREIGN KEY (tenant_id, entry_id) REFERENCES queue_entry (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT "CHK_notification_type" CHECK (type IN ('joined','approaching','ready')),
  CONSTRAINT "CHK_notification_status" CHECK (status IN ('pending','sent','failed','skipped')),
  CONSTRAINT "UQ_notification_idempotency" UNIQUE (entry_id, type, channel, sequence)
)`);
    await q.query(`CREATE INDEX "IDX_notification_entry" ON notification (tenant_id, entry_id)`);
    await q.query(`CREATE INDEX "IDX_notification_status" ON notification (tenant_id, status, created_at)`);

    await q.query(`
CREATE TABLE job (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenant(id),
  type varchar(64) NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status varchar(8) NOT NULL DEFAULT 'pending',
  run_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 5,
  locked_at timestamptz,
  locked_by varchar(64),
  last_error varchar(500),
  dedupe_key varchar(128),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "CHK_job_status" CHECK (status IN ('pending','running','done','dead')),
  CONSTRAINT "CHK_job_tenant" CHECK (tenant_id IS NOT NULL OR type LIKE 'maintenance.%')
)`);
    await q.query(`CREATE INDEX "IDX_job_status_run" ON job (status, run_at)`);
    await q.query(`CREATE INDEX "IDX_job_tenant_type" ON job (tenant_id, type)`);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_job_dedupe_pending" ON job (dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "UQ_job_dedupe_cleanup" ON job (dedupe_key) WHERE dedupe_key LIKE 'cleanup:%' AND status IN ('pending','running','done')`,
    );

    await revokeApiRoles(q);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS job`);
    await q.query(`DROP TABLE IF EXISTS notification`);
    await q.query(`DROP TABLE IF EXISTS push_subscription`);
  }
}
