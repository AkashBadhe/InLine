import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateEntryToken, sha256Hex } from '../common/util/token';

/** Entry token helpers. Only sha256(token) is stored on the entry. */
@Injectable()
export class EntryTokenService {
  constructor(private readonly config: ConfigService) {}

  generate(): { token: string; hash: string } {
    const token = generateEntryToken();
    return { token, hash: sha256Hex(token) };
  }

  hash(token: string): string {
    return sha256Hex(token);
  }

  /** Link a customer opens (also shown as a QR by staff for staff-created entries). */
  url(token: string): string {
    return `${(this.config.get<string>('publicWebUrl') ?? '').replace(/\/+$/, '')}/t/${token}`;
  }
}
