import { MigrationInterface, QueryRunner } from 'typeorm';
import { revokeApiRoles } from '../revoke-api-roles';

export class InitialCore1700000000001 implements MigrationInterface {
  name = 'InitialCore1700000000001';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
CREATE TABLE tenant (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  slug varchar(80) NOT NULL,
  timezone varchar(64) NOT NULL DEFAULT 'Asia/Kolkata',
  default_locale varchar(10) NOT NULL DEFAULT 'en',
  contact_email varchar(254),
  contact_phone varchar(20),
  plan varchar(32),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_tenant_slug" UNIQUE (slug)
)`);

    await q.query(`
CREATE TABLE notification_setting (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  enabled_types text[] NOT NULL DEFAULT '{joined,approaching,ready}',
  enabled_channels text[] NOT NULL DEFAULT '{web-push,console}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_notification_setting_tenant" UNIQUE (tenant_id)
)`);

    await q.query(`
CREATE TABLE branch (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  name varchar(120) NOT NULL,
  address varchar(255),
  phone varchar(20),
  latitude numeric(9,6),
  longitude numeric(9,6),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_branch_tenant_id" UNIQUE (tenant_id, id)
)`);
    await q.query(`CREATE INDEX "IDX_branch_tenant_active" ON branch (tenant_id, is_active)`);

    await q.query(`
CREATE TABLE app_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  email varchar(254) NOT NULL,
  password_hash varchar(72) NOT NULL,
  name varchar(120) NOT NULL,
  role varchar(16) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "CHK_app_user_role" CHECK (role IN ('owner','manager','staff')),
  CONSTRAINT "UQ_app_user_tenant_id" UNIQUE (tenant_id, id)
)`);
    await q.query(`CREATE UNIQUE INDEX "UQ_app_user_email_lower" ON app_user (lower(email))`);
    await q.query(`CREATE INDEX "IDX_app_user_tenant_role" ON app_user (tenant_id, role)`);

    await q.query(`
CREATE TABLE refresh_token (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  user_id uuid NOT NULL,
  family_id uuid NOT NULL,
  token_hash char(64) NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_refresh_token_hash" UNIQUE (token_hash),
  CONSTRAINT "FK_refresh_token_user" FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
)`);
    await q.query(`CREATE INDEX "IDX_refresh_token_user" ON refresh_token (tenant_id, user_id)`);
    await q.query(`CREATE INDEX "IDX_refresh_token_family" ON refresh_token (family_id)`);
    await q.query(`CREATE INDEX "IDX_refresh_token_expires" ON refresh_token (expires_at)`);

    await q.query(`
CREATE TABLE error_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid,
  level varchar(16) NOT NULL DEFAULT 'error',
  message text NOT NULL,
  stack text,
  status int NOT NULL,
  method varchar(10),
  url text,
  meta jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
)`);
    await q.query(`CREATE INDEX "IDX_error_log_tenant_created" ON error_log (tenant_id, created_at DESC)`);

    await revokeApiRoles(q);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS error_log`);
    await q.query(`DROP TABLE IF EXISTS refresh_token`);
    await q.query(`DROP TABLE IF EXISTS app_user`);
    await q.query(`DROP TABLE IF EXISTS branch`);
    await q.query(`DROP TABLE IF EXISTS notification_setting`);
    await q.query(`DROP TABLE IF EXISTS tenant`);
  }
}
