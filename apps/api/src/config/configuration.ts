const int = (v: string | undefined, d: number): number => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : d;
};
const bool = (v: string | undefined, d: boolean): boolean => (v === undefined || v === '' ? d : v === 'true');
const list = (v: string | undefined, d: string[]): string[] =>
  v ? v.split(',').map((s) => s.trim()).filter(Boolean) : d;

export default () => {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    port: int(process.env.PORT, 3000),
    nodeEnv: process.env.NODE_ENV || 'development',
    isProd,
    publicWebUrl: process.env.PUBLIC_WEB_URL || (!isProd ? process.env.CLIENT_URL : undefined) || 'http://localhost:4200',

    database: {
      url: process.env.DATABASE_URL,
      schema: process.env.DATABASE_SCHEMA || 'inline',
      ssl: bool(process.env.DATABASE_SSL, false),
      sslCa: process.env.DATABASE_SSL_CA || undefined,
      poolMax: int(process.env.DATABASE_POOL_MAX, 5),
      logging: bool(process.env.DB_LOGGING, false),
    },

    jwt: {
      secret: process.env.JWT_SECRET,
      refreshSecret: process.env.JWT_REFRESH_SECRET,
      accessTokenExpiry: process.env.JWT_ACCESS_EXPIRY || '15m',
      refreshTokenExpiry: process.env.JWT_REFRESH_EXPIRY || '7d',
      refreshReuseGraceSeconds: int(process.env.REFRESH_REUSE_GRACE_SECONDS, 10),
    },

    google: (() => {
      const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
      const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
      const callbackUrl = (process.env.GOOGLE_CALLBACK_URL || '').trim();
      const placeholder = [clientId, clientSecret].some((v) => v.toLowerCase().startsWith('your-google'));
      return { clientId, clientSecret, callbackUrl, enabled: !!(clientId && clientSecret && callbackUrl) && !placeholder };
    })(),

    security: {
      bcryptRounds: int(process.env.BCRYPT_ROUNDS, 10),
      rateLimitTtl: int(process.env.RATE_LIMIT_TTL, 60),
      rateLimitMax: int(process.env.RATE_LIMIT_GLOBAL_MAX, 300),
      entryTokenEncKey: process.env.ENTRY_TOKEN_ENC_KEY,
    },

    cors: {
      origin: process.env.CORS_ORIGIN || process.env.CLIENT_URL || 'http://localhost:4200',
      credentials: true,
    },

    push: {
      publicKey: process.env.VAPID_PUBLIC_KEY || '',
      privateKey: process.env.VAPID_PRIVATE_KEY || '',
      subject: process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
      endpointAllowlist: list(process.env.PUSH_ENDPOINT_ALLOWLIST, [
        'fcm.googleapis.com',
        'updates.push.services.mozilla.com',
        'web.push.apple.com',
        '*.notify.windows.com',
      ]),
    },

    notifications: {
      console: bool(process.env.NOTIFICATION_CONSOLE, !isProd),
    },

    jobs: {
      enabled: bool(process.env.JOBS_ENABLED, true),
      pollMs: int(process.env.JOB_POLL_MS, 2000),
      batchSize: int(process.env.JOB_BATCH_SIZE, 10),
      sweepMs: int(process.env.JOB_SWEEP_MS, 30000),
    },

    i18n: {
      defaultLocale: process.env.DEFAULT_LOCALE || 'en',
      supportedLocales: list(process.env.SUPPORTED_LOCALES, ['en']),
      defaultPhoneCountryCode: process.env.DEFAULT_PHONE_COUNTRY_CODE || '+91',
    },

    limits: {
      branches: int(process.env.LIMIT_BRANCHES, 100),
      queues: int(process.env.LIMIT_QUEUES, 500),
      servicesPerQueue: int(process.env.LIMIT_SERVICES_PER_QUEUE, 200),
      resourcesPerQueue: int(process.env.LIMIT_RESOURCES_PER_QUEUE, 500),
    },
  };
};
