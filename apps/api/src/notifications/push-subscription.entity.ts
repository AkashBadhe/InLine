import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from '../database/odm';

@Entity('push_subscription')
export class PushSubscription {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) tenantId: string;
  @Column({ type: 'uuid' }) entryId: string;
  @Column({ type: 'text' }) endpoint: string;
  @Column({ type: 'varchar', length: 128 }) p256dh: string;
  @Column({ type: 'varchar', length: 64 }) auth: string;
  /** Entry token encrypted with AES-256-GCM (never plaintext). */
  @Column({ type: 'text' }) tokenEnc: string;
  @Column({ type: 'varchar', length: 255, nullable: true }) userAgent: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
