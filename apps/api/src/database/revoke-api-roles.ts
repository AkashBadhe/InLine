import { QueryRunner } from 'typeorm';

/**
 * Supabase exposes tables to PostgREST through the `anon` and `authenticated` roles.
 * InLine never uses PostgREST, so every grant to those roles is removed. Guarded so
 * a plain local Postgres (without those roles) works unchanged. The schema name is
 * taken from current_schema(), so the same migration runs in `inline` and in test schemas.
 */
export async function revokeApiRoles(queryRunner: QueryRunner): Promise<void> {
  await queryRunner.query(`
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA %I FROM %I', current_schema(), r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I', current_schema(), r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM %I', current_schema(), r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA %I FROM %I', current_schema(), r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON TABLES FROM %I', current_schema(), r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM %I', current_schema(), r);
    END IF;
  END LOOP;
END $$;`);
}
