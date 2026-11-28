import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from '../database/odm';

@Entity('queue')
export class Queue {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) tenantId: string;
  @Column({ type: 'uuid' }) branchId: string;
  @Column({ type: 'varchar', length: 120 }) name: string;
  @Column({ type: 'varchar', length: 80 }) slug: string;
  @Column({ type: 'varchar', length: 4 }) ticketPrefix: string;
  @Column({ type: 'varchar', length: 32, default: 'fcfs' }) strategyKey: string;
  @Column({ type: 'boolean', default: true }) isActive: boolean;
  @Column({ type: 'boolean', default: true }) acceptingJoins: boolean;
  @Column({ type: 'varchar', length: 10, default: 'en' }) defaultLocale: string;
  @Column({ type: 'boolean', default: false }) askService: boolean;
  @Column({ type: 'boolean', default: false }) askPartySize: boolean;
  @Column({ type: 'int', default: 20 }) maxPartySize: number;
  @Column({ type: 'varchar', length: 10, default: 'optional' }) phoneMode: 'hidden' | 'optional' | 'required';
  @Column({ type: 'varchar', length: 10, default: 'optional' }) emailMode: 'hidden' | 'optional';
  @Column({ type: 'int', default: 10 }) defaultServiceMinutes: number;
  @Column({ type: 'int', default: 300 }) noShowGraceSeconds: number;
  @Column({ type: 'int', nullable: true, default: 2 }) approachingThresholdPositions: number | null;
  @Column({ type: 'int', nullable: true }) approachingThresholdMinutes: number | null;
  @Column({ type: 'boolean', default: false }) priorityEnabled: boolean;
  @Column({ type: 'varchar', length: 8, default: 'daily' }) ticketCounterReset: 'daily' | 'never';
  @Column({ type: 'int', nullable: true }) maxWaiting: number | null;
  @Column({ type: 'varchar', length: 10, default: 'private' }) discoveryVisibility: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
