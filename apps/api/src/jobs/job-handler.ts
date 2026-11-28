import { Job } from './job.entity';

export const JOB_HANDLERS = 'JOB_HANDLERS';

export interface JobHandler {
  readonly type: string;
  handle(job: Job): Promise<void>;
}

/** Thrown by a handler to have the runner re-queue the job with backoff. */
export class RetryableJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryableJobError';
  }
}
