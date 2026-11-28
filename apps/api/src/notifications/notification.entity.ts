import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from '../database/odm';

export type NotificationType = 'joined' | 'approaching' | 'ready';
export type NotificationStatus = 'pending' | 'sent' | 'failed' | 'skipped';

@Entity('notification')
export class Notification {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) tenantId: string;
  @Column({ type: 'uuid' }) entryId: string;
  @Column({ type: 'varchar', length: 12 }) type: NotificationType;
  @Column({ type: 'varchar', length: 32 }) channel: string;
  @Column({ type: 'int', default: 0 }) sequence: number;
  @Column({ type: 'varchar', length: 8, default: 'pending' }) status: NotificationStatus;
  @Column({ type: 'int', default: 0 }) attempts: number;
  @Column({ type: 'varchar', length: 500, nullable: true }) lastError: string | null;
  @Column({ type: 'timestamptz', nullable: true }) sentAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
