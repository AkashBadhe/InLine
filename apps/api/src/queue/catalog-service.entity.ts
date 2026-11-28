import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from '../database/odm';

/** A service offered by a queue (table `service`; named CatalogService to avoid clashing with Nest services). */
@Entity('service')
export class CatalogService {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) tenantId: string;
  @Column({ type: 'uuid' }) queueId: string;
  @Column({ type: 'varchar', length: 120 }) name: string;
  @Column({ type: 'int', nullable: true }) durationMinutes: number | null;
  @Column({ type: 'boolean', default: true }) isActive: boolean;
  @Column({ type: 'int', default: 0 }) sortOrder: number;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
