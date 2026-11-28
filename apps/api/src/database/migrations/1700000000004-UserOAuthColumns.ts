import { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds Google sign-in columns to app_user. Existing rows stay provider 'local', unverified. */
export class UserOAuthColumns1700000000004 implements MigrationInterface {
  name = 'UserOAuthColumns1700000000004';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE app_user ADD COLUMN provider varchar(16) NOT NULL DEFAULT 'local'`);
    await q.query(`ALTER TABLE app_user ADD COLUMN provider_id varchar(64)`);
    await q.query(`ALTER TABLE app_user ADD COLUMN email_verified boolean NOT NULL DEFAULT false`);
    await q.query(
      `ALTER TABLE app_user ADD CONSTRAINT "CHK_app_user_provider" CHECK (provider IN ('local','google'))`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "UQ_app_user_provider_id" ON app_user (provider, provider_id) WHERE provider_id IS NOT NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "UQ_app_user_provider_id"`);
    await q.query(`ALTER TABLE app_user DROP CONSTRAINT IF EXISTS "CHK_app_user_provider"`);
    await q.query(`ALTER TABLE app_user DROP COLUMN IF EXISTS email_verified`);
    await q.query(`ALTER TABLE app_user DROP COLUMN IF EXISTS provider_id`);
    await q.query(`ALTER TABLE app_user DROP COLUMN IF EXISTS provider`);
  }
}
