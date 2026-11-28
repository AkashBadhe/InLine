import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { DataSource } from '../src/database/odm';
import { AppModule } from '../src/app.module';
import { Clock, FakeClock } from '../src/common/clock/clock';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { createTestDb, TestDb } from './db';

export interface TestApp {
  app: INestApplication;
  db: TestDb;
  ds: DataSource;
  clock: FakeClock;
  http: () => ReturnType<typeof request>;
  close(): Promise<void>;
}

export interface BootOptions {
  /** extra env for this app instance (e.g. SUPPORTED_LOCALES) */
  env?: Record<string, string>;
  listen?: boolean;
}

/** Boots the whole API on a fresh database of the local test MongoDB. */
export async function bootApp(opts: BootOptions = {}): Promise<TestApp> {
  const db = await createTestDb();
  const previous: Record<string, string | undefined> = {};
  const env = { MONGODB_DB_NAME: db.dbName, MONGODB_URI: db.uri, ...(opts.env ?? {}) };
  for (const [k, v] of Object.entries(env)) {
    previous[k] = process.env[k];
    process.env[k] = v;
  }
  const clock = new FakeClock(new Date());
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock)
      .useValue(clock)
      .compile();
    const app = moduleRef.createNestApplication();
    app.useGlobalFilters(app.get(HttpExceptionFilter));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    if (opts.listen) await app.listen(0);
    return {
      app,
      db,
      ds: app.get(DataSource),
      clock,
      http: () => request(app.getHttpServer()),
      close: async () => {
        await app.close().catch(() => undefined);
        await db.drop();
      },
    };
  } catch (err) {
    await db.drop().catch(() => undefined);
    throw err;
  } finally {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// ---------- API helpers ----------

export interface Session {
  token: string;
  cookie: string;
  user: any;
  tenantId: string;
  email: string;
}

let counter = 0;
export const unique = (p: string) => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`;

export async function register(t: TestApp, name = unique('Biz')): Promise<Session> {
  const email = `${unique('owner')}@example.com`;
  const res = await t.http().post('/api/auth/register').send({
    businessName: name,
    ownerName: 'Olivia Owner',
    email,
    password: 'Passw0rd!long',
  });
  if (res.status !== 201) throw new Error(`register failed ${res.status} ${JSON.stringify(res.body)}`);
  return session(res, email);
}

export function session(res: request.Response, email: string): Session {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = (raw ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith('refreshToken=')) ?? '';
  return { token: res.body.data.accessToken, cookie, user: res.body.data.user, tenantId: res.body.data.user.tenantId, email };
}

export const auth = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

export interface QueueFixture {
  branchId: string;
  queue: any;
  services: any[];
  resources: any[];
}

/** Branch (default Main), queue, optional services and resources. */
export async function makeQueue(
  t: TestApp,
  s: Session,
  over: Record<string, unknown> = {},
  opts: { services?: Array<{ name: string; durationMinutes?: number }>; resources?: number } = {},
): Promise<QueueFixture> {
  const branches = await t.http().get('/api/branches').set(auth(s));
  const branchId = branches.body.data[0].id;
  const q = await t
    .http()
    .post('/api/queues')
    .set(auth(s))
    .send({ branchId, name: unique('Queue'), ...over });
  if (q.status !== 201) throw new Error(`queue create failed ${q.status} ${JSON.stringify(q.body)}`);
  const services: any[] = [];
  for (const svc of opts.services ?? []) {
    const r = await t.http().post(`/api/queues/${q.body.data.id}/services`).set(auth(s)).send(svc);
    if (r.status !== 201) throw new Error(`service create failed ${JSON.stringify(r.body)}`);
    services.push(r.body.data);
  }
  const resources: any[] = [];
  for (let i = 0; i < (opts.resources ?? 0); i++) {
    const r = await t.http().post(`/api/queues/${q.body.data.id}/resources`).set(auth(s)).send({ name: `Counter ${i + 1}`, type: 'counter' });
    if (r.status !== 201) throw new Error(`resource create failed ${JSON.stringify(r.body)}`);
    resources.push(r.body.data);
  }
  return { branchId, queue: q.body.data, services, resources };
}

export async function publicJoin(t: TestApp, slug: string, body: Record<string, unknown> = {}): Promise<request.Response> {
  return t
    .http()
    .post(`/api/public/queues/${slug}/entries`)
    .send({ name: unique('Cust'), ...body });
}
