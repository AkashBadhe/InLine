import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from '../database/odm';

export type EntryStatus = 'waiting' | 'called' | 'serving' | 'served' | 'cancelled' | 'skipped' | 'no_show';

@Entity('queue_entry')
export class QueueEntry {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) tenantId: string;
  @Column({ type: 'uuid' }) queueId: string;
  @Column({ type: 'uuid' }) branchId: string;
  @Column({ type: 'uuid', nullable: true }) serviceId: string | null;
  @Column({ type: 'uuid', nullable: true }) resourceId: string | null;
  @Column({ type: 'uuid', nullable: true }) customerId: string | null;
  @Column({ type: 'char', length: 64, nullable: true }) tokenHash: string | null;
  @Column({ type: 'int' }) displayNumber: number;
  @Column({ type: 'varchar', length: 12 }) displayCode: string;
  @Column({ type: 'date' }) businessDate: string;
  @Column({ type: 'varchar', length: 80, nullable: true }) name: string | null;
  @Column({ type: 'varchar', length: 16, nullable: true }) phone: string | null;
  @Column({ type: 'varchar', length: 254, nullable: true }) email: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes: string | null;
  @Column({ type: 'int', default: 1 }) partySize: number;
  @Column({ type: 'varchar', length: 10, default: 'en' }) locale: string;
  @Column({ type: 'varchar', length: 8 }) source: 'self' | 'staff';
  @Column({ type: 'smallint', default: 0 }) priority: number;
  @Column({ type: 'varchar', length: 10, default: 'waiting' }) status: EntryStatus;
  @Column({ type: 'timestamptz' }) queuedAt: Date;
  @Column({ type: 'timestamptz' }) joinedAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) calledAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) startedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) completedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) cancelledAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) skippedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) noShowAt: Date | null;
  @Column({ type: 'int', default: 0 }) callCount: number;
  @Column({ type: 'timestamptz', nullable: true }) noShowDeadlineAt: Date | null;
  @Column({ type: 'varchar', length: 8, nullable: true }) cancelledBy: 'customer' | 'staff' | null;
  @Column({ type: 'int', default: 0 }) positionAtJoin: number;
  @Column({ type: 'boolean', default: false }) withinThresholdAtJoin: boolean;
  @Column({ type: 'uuid', nullable: true }) clientRequestId: string | null;
  @Column({ type: 'timestamptz', nullable: true }) anonymisedAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
