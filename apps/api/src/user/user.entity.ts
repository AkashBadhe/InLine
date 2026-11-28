import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from '../database/odm';

export type UserRole = 'owner' | 'manager' | 'staff';
export const USER_ROLES: UserRole[] = ['owner', 'manager', 'staff'];

export type UserProvider = 'local' | 'google';

@Entity('app_user')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) tenantId: string;
  @Column({ type: 'varchar', length: 254 }) email: string;
  @Column({ type: 'varchar', length: 72 }) passwordHash: string;
  @Column({ type: 'varchar', length: 120 }) name: string;
  @Column({ type: 'varchar', length: 16 }) role: UserRole;
  @Column({ type: 'boolean', default: true }) isActive: boolean;
  @Column({ type: 'varchar', length: 16, default: 'local' }) provider: UserProvider;
  @Column({ type: 'varchar', length: 64, nullable: true }) providerId: string | null;
  @Column({ type: 'boolean', default: false }) emailVerified: boolean;
  @Column({ type: 'timestamptz', nullable: true }) lastLoginAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
