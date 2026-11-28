import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { HealthRepository } from './health.repository';

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(private readonly repo: HealthRepository) {}

  @Public()
  @Get()
  root() {
    return { name: 'InLine API', status: 'ok' };
  }

  @Public()
  @Get('health')
  async health() {
    try {
      await this.repo.ping();
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    }
  }
}
