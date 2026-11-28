import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type JobStatus = 'pending' | 'running' | 'done' | 'dead';

@Entity('job')
export class Job {
  @PrimaryGeneratedColumn('uuid') id: string;
  /** Nullable only for system `maintenance.*` jobs (documented exception). */
  @Column({ type: 'uuid', nullable: true }) tenantId: string | null;
  @Column({ type: 'varchar', length: 64 }) type: string;
  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` }) payload: Record<string, any>;
  @Column({ type: 'varchar', length: 8, default: 'pending' }) status: JobStatus;
  @Column({ type: 'timestamptz', default: () => 'now()' }) runAt: Date;
  @Column({ type: 'int', default: 0 }) attempts: number;
  @Column({ type: 'int', default: 5 }) maxAttempts: number;
  @Column({ type: 'timestamptz', nullable: true }) lockedAt: Date | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) lockedBy: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) lastError: string | null;
  @Column({ type: 'varchar', length: 128, nullable: true }) dedupeKey: string | null;
  @Column({ type: 'timestamptz', nullable: true }) completedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
