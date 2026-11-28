import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from '../../database/odm';

@Entity('error_log')
export class ErrorLog {
  @PrimaryGeneratedColumn('uuid') id: string;
  /** Nullable: errors before authentication have no tenant (documented exception). */
  @Column({ type: 'uuid', nullable: true }) tenantId: string | null;
  @Column({ type: 'varchar', length: 16, default: 'error' }) level: string;
  @Column({ type: 'text' }) message: string;
  @Column({ type: 'text', nullable: true }) stack: string | null;
  @Column({ type: 'int' }) status: number;
  @Column({ type: 'varchar', length: 10, nullable: true }) method: string | null;
  @Column({ type: 'text', nullable: true }) url: string | null;
  @Column({ type: 'jsonb', nullable: true }) meta: Record<string, unknown> | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
