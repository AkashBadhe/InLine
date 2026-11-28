import { Injectable } from '@nestjs/common';
import { DataSource } from '../database/odm';

@Injectable()
export class HealthRepository {
  constructor(private readonly ds: DataSource) {}

  async ping(): Promise<void> {
    await this.ds.ping();
  }
}
