import {
  DynamicModule,
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationShutdown,
  OnModuleInit,
  Provider,
} from '@nestjs/common';
import { MongoClient } from 'mongodb';
import { DataSource } from './odm';
import { ensureIndexes } from './indexes';

/** Injection token for the raw Repository<E> of an entity (mirrors @nestjs/typeorm). */
export const getRepositoryToken = (entity: Function): string => `ODM_REPO_${entity.name}`;
export const InjectRepository = (entity: Function) => Inject(getRepositoryToken(entity));

export interface MongoSettings {
  uri: string;
  dbName: string;
  maxPoolSize?: number;
  /** Create/verify indexes on startup (default true). */
  ensureIndexes?: boolean;
}

export function mongoSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): MongoSettings {
  return {
    uri: env.MONGODB_URI as string,
    dbName: env.MONGODB_DB_NAME || 'inline',
    maxPoolSize: parseInt(env.MONGODB_POOL_MAX || '10', 10) || 10,
  };
}

/** Opens a client and returns a DataSource. Used by the app module and by CLI scripts (seed). */
export async function connectMongo(s: MongoSettings): Promise<DataSource> {
  const client = new MongoClient(s.uri, {
    maxPoolSize: s.maxPoolSize ?? 10,
    serverSelectionTimeoutMS: 10_000,
    retryWrites: true,
    appName: 'inline-api',
  });
  await client.connect();
  return new DataSource(client, client.db(s.dbName));
}

@Injectable()
class OdmLifecycle implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Mongo');

  constructor(
    private readonly ds: DataSource,
    @Inject('ODM_SETTINGS') private readonly settings: MongoSettings,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.settings.ensureIndexes === false) return;
    const created = await ensureIndexes(this.ds.db);
    this.logger.log(`Indexes verified (${created} definitions)`);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.ds.client.close();
  }
}

@Global()
@Module({})
export class OdmModule {
  static forRootAsync(opts: { inject?: any[]; useFactory: (...args: any[]) => MongoSettings | Promise<MongoSettings> }): DynamicModule {
    const settings: Provider = { provide: 'ODM_SETTINGS', inject: opts.inject ?? [], useFactory: opts.useFactory };
    const dataSource: Provider = {
      provide: DataSource,
      inject: ['ODM_SETTINGS'],
      useFactory: (s: MongoSettings) => connectMongo(s),
    };
    return {
      module: OdmModule,
      providers: [settings, dataSource, OdmLifecycle],
      exports: [DataSource],
    };
  }

  /** Registers Repository<E> providers (inject with @InjectRepository(E)). */
  static forFeature(entities: Function[]): DynamicModule {
    const providers: Provider[] = entities.map((e) => ({
      provide: getRepositoryToken(e),
      inject: [DataSource],
      useFactory: (ds: DataSource) => ds.getRepository(e as any),
    }));
    return { module: OdmModule, providers, exports: providers };
  }
}
