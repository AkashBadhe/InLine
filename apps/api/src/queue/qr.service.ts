import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as QRCode from 'qrcode';
import { CodedException, ErrorCodes } from '../common/error-codes';

@Injectable()
export class QrService {
  constructor(private readonly config: ConfigService) {}

  joinUrl(slug: string): string {
    const base = (this.config.get<string>('publicWebUrl') ?? '').replace(/\/+$/, '');
    return `${base}/q/${slug}`;
  }

  async render(slug: string, format: 'png' | 'svg', size: number): Promise<Buffer | string> {
    const url = this.joinUrl(slug);
    try {
      if (format === 'svg') return await QRCode.toString(url, { type: 'svg', margin: 2 });
      return await QRCode.toBuffer(url, { type: 'png', width: size, margin: 2 });
    } catch {
      throw new CodedException(500, ErrorCodes.QR_FAILED, 'Could not generate QR code');
    }
  }
}
