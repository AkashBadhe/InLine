import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

export interface QueueChanged {
  tenantId: string;
  queueId: string;
  /** entries whose own view must be pushed even if not waiting (e.g. just called) */
  entryIds: string[];
  /** anonymised entries: customers get `status: 'deleted'` and are disconnected */
  deletedEntryIds?: string[];
}

/** In-process bus. Mutations publish AFTER commit; the gateway subscribes. */
@Injectable()
export class QueueEventsBus {
  private readonly subject = new Subject<QueueChanged>();

  get events$(): Observable<QueueChanged> {
    return this.subject.asObservable();
  }

  publish(event: QueueChanged): void {
    this.subject.next(event);
  }
}
