import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from '../database/odm';

export type JobStatus = 'pending' | 'running' | 'done' | 'dead';

@Entity('job')
export class Job {
  @PrimaryGeneratedColumn('uuid') id: string;
  /** Nullable only for system `maintenance.*` jobs (documented exception). */
  @Column({ type: 'uuid', nullable: true }) tenantId: string | null;
  @Column({ type: 'varchar', length: 64 }) type: string;
  @Column({ type: 'jsonb', default: () => ({}) }) payload: Record<string, any>;
  @Column({ type: 'varchar', length: 8, default: 'pending' }) status: JobStatus;
  @Column({ type: 'timestamptz', default: () => new Date() }) runAt: Date;
  @Column({ type: 'int', default: 0 }) attempts: number;
  @Column({ type: 'int', default: 5 }) maxAttempts: number;
  @Column({ type: 'timestamptz', nullable: true }) lockedAt: Date | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) lockedBy: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) lastError: string | null;
  @Column({ type: 'varchar', length: 128, nullable: true }) dedupeKey: string | null;
  /** Equals dedupeKey while the job must stay unique (see database/indexes.ts UQ_job_dedupe), else null. */
  @Column({ type: 'varchar', length: 128, nullable: true }) dedupeActive: string | null;
  @Column({ type: 'timestamptz', nullable: true }) completedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
