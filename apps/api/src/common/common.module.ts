import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Clock, SystemClock } from './clock/clock';
import { ErrorLog } from './entities/error-log.entity';
import { ErrorLogRepository } from './logs/error-log.repository';
import { LogsController } from './logs/logs.controller';
import { HttpExceptionFilter } from './filters/http-exception.filter';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([ErrorLog])],
  controllers: [LogsController],
  providers: [{ provide: Clock, useClass: SystemClock }, ErrorLogRepository, HttpExceptionFilter],
  exports: [Clock, ErrorLogRepository, HttpExceptionFilter],
})
export class CommonModule {}
