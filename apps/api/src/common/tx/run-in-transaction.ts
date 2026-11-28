import { Logger } from '@nestjs/common';
import { DataSource, EntityManager, duplicateKeyIndex, isDuplicateKey, isRetryableTxError } from '../../database/odm';
import { CodedException, ErrorCodes } from '../error-codes';

const logger = new Logger('Tx');

/**
 * Runs `fn` in a MongoDB transaction. The driver already retries transient errors inside
 * withTransaction; anything still transient after that is retried here up to 3 times in
 * total, then answers 503 RETRY.
 */
export async function runInTransaction<T>(ds: DataSource, fn: (manager: EntityManager) => Promise<T>): Promise<T> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await ds.transaction(fn);
    } catch (err: any) {
      if (isRetryableTxError(err)) {
        logger.warn(`Transaction retry ${attempt}/3 after write conflict`);
        continue;
      }
      throw err;
    }
  }
  logger.error('Transaction retries exhausted');
  throw new CodedException(503, ErrorCodes.RETRY, 'Please retry');
}

/**
 * Kept for the existing call sites: a MongoDB duplicate-key error reports as '23505'
 * (PostgreSQL unique_violation) and pgConstraint() returns the violated index name,
 * which matches the old constraint name (see database/indexes.ts).
 */
export function pgErrorCode(err: any): string | undefined {
  if (isDuplicateKey(err)) return '23505';
  return err?.code !== undefined ? String(err.code) : undefined;
}

export function pgConstraint(err: any): string | undefined {
  return isDuplicateKey(err) ? duplicateKeyIndex(err) : undefined;
}
