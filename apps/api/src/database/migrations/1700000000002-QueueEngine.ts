import { MigrationInterface, QueryRunner } from 'typeorm';
import { revokeApiRoles } from '../revoke-api-roles';

export class QueueEngine1700000000002 implements MigrationInterface {
  name = 'QueueEngine1700000000002';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
CREATE TABLE queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  branch_id uuid NOT NULL,
  name varchar(120) NOT NULL,
  slug varchar(80) NOT NULL,
  ticket_prefix varchar(4) NOT NULL,
  strategy_key varchar(32) NOT NULL DEFAULT 'fcfs',
  is_active boolean NOT NULL DEFAULT true,
  accepting_joins boolean NOT NULL DEFAULT true,
  default_locale varchar(10) NOT NULL DEFAULT 'en',
  ask_service boolean NOT NULL DEFAULT false,
  ask_party_size boolean NOT NULL DEFAULT false,
  max_party_size int NOT NULL DEFAULT 20,
  phone_mode varchar(10) NOT NULL DEFAULT 'optional',
  email_mode varchar(10) NOT NULL DEFAULT 'optional',
  default_service_minutes int NOT NULL DEFAULT 10,
  no_show_grace_seconds int NOT NULL DEFAULT 300,
  approaching_threshold_positions int DEFAULT 2,
  approaching_threshold_minutes int,
  priority_enabled boolean NOT NULL DEFAULT false,
  ticket_counter_reset varchar(8) NOT NULL DEFAULT 'daily',
  max_waiting int,
  discovery_visibility varchar(10) NOT NULL DEFAULT 'private',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_queue_tenant_id" UNIQUE (tenant_id, id),
  CONSTRAINT "FK_queue_branch" FOREIGN KEY (tenant_id, branch_id) REFERENCES branch (tenant_id, id),
  CONSTRAINT "CHK_queue_phone_mode" CHECK (phone_mode IN ('hidden','optional','required')),
  CONSTRAINT "CHK_queue_email_mode" CHECK (email_mode IN ('hidden','optional')),
  CONSTRAINT "CHK_queue_counter_reset" CHECK (ticket_counter_reset IN ('daily','never')),
  CONSTRAINT "CHK_queue_thr_positions" CHECK (approaching_threshold_positions IS NULL OR approaching_threshold_positions BETWEEN 1 AND 50),
  CONSTRAINT "CHK_queue_thr_minutes" CHECK (approaching_threshold_minutes IS NULL OR approaching_threshold_minutes BETWEEN 1 AND 240),
  CONSTRAINT "CHK_queue_default_minutes" CHECK (default_service_minutes BETWEEN 1 AND 480),
  CONSTRAINT "CHK_queue_grace" CHECK (no_show_grace_seconds BETWEEN 30 AND 3600),
  CONSTRAINT "CHK_queue_party" CHECK (max_party_size BETWEEN 1 AND 100),
  CONSTRAINT "CHK_queue_max_waiting" CHECK (max_waiting IS NULL OR max_waiting >= 1),
  CONSTRAINT "CHK_queue_prefix" CHECK (ticket_prefix ~ '^[A-Z]{1,4}$'),
  CONSTRAINT "CHK_queue_slug" CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
)`);
    await q.query(`CREATE UNIQUE INDEX "UQ_queue_slug" ON queue (slug)`);
    await q.query(`CREATE INDEX "IDX_queue_tenant_branch" ON queue (tenant_id, branch_id)`);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_queue_prefix_active_branch" ON queue (tenant_id, branch_id, ticket_prefix) WHERE is_active`,
    );

    await q.query(`
CREATE TABLE service (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  queue_id uuid NOT NULL,
  name varchar(120) NOT NULL,
  duration_minutes int,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_service_tenant_id" UNIQUE (tenant_id, id),
  CONSTRAINT "FK_service_queue" FOREIGN KEY (tenant_id, queue_id) REFERENCES queue (tenant_id, id),
  CONSTRAINT "CHK_service_duration" CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 480)
)`);
    await q.query(`CREATE INDEX "IDX_service_queue" ON service (tenant_id, queue_id, is_active, sort_order)`);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_service_name_active" ON service (tenant_id, queue_id, lower(name)) WHERE is_active`,
    );

    await q.query(`
CREATE TABLE resource (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  queue_id uuid NOT NULL,
  name varchar(120) NOT NULL,
  type varchar(10) NOT NULL,
  capacity int NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_resource_tenant_id" UNIQUE (tenant_id, id),
  CONSTRAINT "FK_resource_queue" FOREIGN KEY (tenant_id, queue_id) REFERENCES queue (tenant_id, id),
  CONSTRAINT "CHK_resource_type" CHECK (type IN ('counter','table','provider')),
  CONSTRAINT "CHK_resource_capacity" CHECK (capacity BETWEEN 1 AND 100)
)`);
    await q.query(`CREATE INDEX "IDX_resource_queue" ON resource (tenant_id, queue_id, is_active)`);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_resource_name_active" ON resource (tenant_id, queue_id, lower(name)) WHERE archived_at IS NULL`,
    );

    await q.query(`
CREATE TABLE queue_ticket_counter (
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  queue_id uuid NOT NULL,
  business_date date NOT NULL,
  last_value int NOT NULL,
  PRIMARY KEY (queue_id, business_date),
  CONSTRAINT "FK_ticket_counter_queue" FOREIGN KEY (tenant_id, queue_id) REFERENCES queue (tenant_id, id)
)`);

    await q.query(`
CREATE TABLE queue_entry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  queue_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  service_id uuid,
  resource_id uuid,
  customer_id uuid,
  token_hash char(64),
  display_number int NOT NULL,
  display_code varchar(12) NOT NULL,
  business_date date NOT NULL,
  name varchar(80),
  phone varchar(16),
  email varchar(254),
  notes varchar(500),
  party_size int NOT NULL DEFAULT 1,
  locale varchar(10) NOT NULL DEFAULT 'en',
  source varchar(8) NOT NULL,
  priority smallint NOT NULL DEFAULT 0,
  status varchar(10) NOT NULL DEFAULT 'waiting',
  queued_at timestamptz NOT NULL,
  joined_at timestamptz NOT NULL,
  called_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  skipped_at timestamptz,
  no_show_at timestamptz,
  call_count int NOT NULL DEFAULT 0,
  no_show_deadline_at timestamptz,
  cancelled_by varchar(8),
  position_at_join int NOT NULL DEFAULT 0,
  within_threshold_at_join boolean NOT NULL DEFAULT false,
  client_request_id uuid,
  anonymised_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_queue_entry_tenant_id" UNIQUE (tenant_id, id),
  CONSTRAINT "FK_entry_queue" FOREIGN KEY (tenant_id, queue_id) REFERENCES queue (tenant_id, id),
  CONSTRAINT "FK_entry_branch" FOREIGN KEY (tenant_id, branch_id) REFERENCES branch (tenant_id, id),
  CONSTRAINT "FK_entry_service" FOREIGN KEY (tenant_id, service_id) REFERENCES service (tenant_id, id),
  CONSTRAINT "FK_entry_resource" FOREIGN KEY (tenant_id, resource_id) REFERENCES resource (tenant_id, id),
  CONSTRAINT "CHK_entry_source" CHECK (source IN ('self','staff')),
  CONSTRAINT "CHK_entry_status" CHECK (status IN ('waiting','called','serving','served','cancelled','skipped','no_show')),
  CONSTRAINT "CHK_entry_cancelled_by" CHECK (cancelled_by IS NULL OR cancelled_by IN ('customer','staff')),
  CONSTRAINT "CHK_entry_name" CHECK (anonymised_at IS NOT NULL OR name IS NOT NULL)
)`);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_queue_entry_number" ON queue_entry (queue_id, business_date, display_number)`,
    );
    await q.query(
      `CREATE INDEX "IDX_entry_hot" ON queue_entry (tenant_id, queue_id, status, queued_at, id)`,
    );
    await q.query(`CREATE INDEX "IDX_entry_queue_joined" ON queue_entry (tenant_id, queue_id, joined_at)`);
    await q.query(`CREATE INDEX "IDX_entry_branch_joined" ON queue_entry (tenant_id, branch_id, joined_at)`);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_queue_entry_token_hash" ON queue_entry (token_hash) WHERE token_hash IS NOT NULL`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "UQ_queue_entry_client_request" ON queue_entry (queue_id, client_request_id) WHERE client_request_id IS NOT NULL`,
    );
    await q.query(
      `CREATE INDEX "IDX_entry_noshow_deadline" ON queue_entry (no_show_deadline_at) WHERE status = 'called'`,
    );
    await q.query(
      `CREATE INDEX "IDX_entry_phone" ON queue_entry (tenant_id, phone) WHERE phone IS NOT NULL`,
    );

    await revokeApiRoles(q);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS queue_entry`);
    await q.query(`DROP TABLE IF EXISTS queue_ticket_counter`);
    await q.query(`DROP TABLE IF EXISTS resource`);
    await q.query(`DROP TABLE IF EXISTS service`);
    await q.query(`DROP TABLE IF EXISTS queue`);
  }
}
