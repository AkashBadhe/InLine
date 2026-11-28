import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from '../database/odm';

@Entity('tenant')
export class Tenant {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'varchar', length: 120 }) name: string;
  @Column({ type: 'varchar', length: 80 }) slug: string;
  @Column({ type: 'varchar', length: 64, default: 'Asia/Kolkata' }) timezone: string;
  @Column({ type: 'varchar', length: 10, default: 'en' }) defaultLocale: string;
  @Column({ type: 'varchar', length: 254, nullable: true }) contactEmail: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) contactPhone: string | null;
  @Column({ type: 'varchar', length: 32, nullable: true }) plan: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
