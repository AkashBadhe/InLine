import { Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { CodedException, ErrorCodes } from '../error-codes';

const logger = new Logger('Tx');
const RETRYABLE = new Set(['40P01', '40001']);

/**
 * Runs `fn` in a transaction. Retries up to 3 times on deadlock (40P01) or
 * serialisation failure (40001), then answers 503 RETRY.
 */
export async function runInTransaction<T>(
  ds: DataSource,
  fn: (manager: EntityManager) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await ds.transaction(fn);
    } catch (err: any) {
      const code = err?.code ?? err?.driverError?.code;
      if (RETRYABLE.has(code)) {
        logger.warn(`Transaction retry ${attempt}/3 after ${code}`);
        continue;
      }
      throw err;
    }
  }
  logger.error('Transaction retries exhausted');
  throw new CodedException(503, ErrorCodes.RETRY, 'Please retry');
}

export function pgErrorCode(err: any): string | undefined {
  return err?.code ?? err?.driverError?.code;
}
export function pgConstraint(err: any): string | undefined {
  return err?.constraint ?? err?.driverError?.constraint;
}
