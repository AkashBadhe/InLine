import { Column, Entity, PrimaryColumn } from '../database/odm';

@Entity('queue_ticket_counter')
export class QueueTicketCounter {
  @Column({ type: 'uuid' }) tenantId: string;
  @PrimaryColumn({ type: 'uuid' }) queueId: string;
  @PrimaryColumn({ type: 'date' }) businessDate: string;
  @Column({ type: 'int' }) lastValue: number;
}
