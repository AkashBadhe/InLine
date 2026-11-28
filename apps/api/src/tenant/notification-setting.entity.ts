import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from '../database/odm';

@Entity('notification_setting')
export class NotificationSetting {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) tenantId: string;
  @Column({ type: 'text', array: true, default: () => ['joined', 'approaching', 'ready'] }) enabledTypes: string[];
  @Column({ type: 'text', array: true, default: () => ['web-push', 'console'] }) enabledChannels: string[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
