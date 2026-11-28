import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService);

  app.useLogger(app.get(Logger));

  if (config.get<boolean>('isProd')) {
    // Behind nginx: throttling must see the client IP
    (app.getHttpAdapter().getInstance() as any).set('trust proxy', 1);
  }

  app.useGlobalFilters(app.get(HttpExceptionFilter));
  app.useGlobalInterceptors(new LoggingInterceptor(), new TransformInterceptor());

  app.use(helmet({ referrerPolicy: { policy: 'no-referrer' } }));
  app.use(cookieParser());

  app.enableCors({
    origin: config.get<string>('cors.origin').split(',').map((s) => s.trim()),
    credentials: true,
  });

  app.setGlobalPrefix('api');

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));

  const swagger = new DocumentBuilder()
    .setTitle('InLine API')
    .setDescription('Multi-tenant digital queue management')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swagger));

  const port = config.get<number>('port');
  await app.listen(port);
  console.log('==========================================');
  console.log('  InLine API');
  console.log(`  API:     http://localhost:${port}/api`);
  console.log(`  Swagger: http://localhost:${port}/api/docs`);
  console.log('==========================================');
}

bootstrap().catch((err) => {
  // Never print the full error object: it could embed connection details
  const msg = err instanceof Error ? err.message : 'unknown';
  console.error('Fatal startup error:', msg.replace(/mongodb(\+srv)?:\/\/\S+/gi, '[redacted-url]'));
  process.exit(1);
});
