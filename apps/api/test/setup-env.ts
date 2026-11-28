// Test environment defaults. MONGODB_URI is never read from .env here.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-access-secret-0123456789abcdef0123';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789abcdef01';
process.env.PUBLIC_WEB_URL = 'http://localhost:4200';
process.env.ENTRY_TOKEN_ENC_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.JOBS_ENABLED = 'false';
process.env.BCRYPT_ROUNDS = '4';
process.env.RATE_LIMIT_GLOBAL_MAX = '100000';
process.env.NOTIFICATION_CONSOLE = 'false';
process.env.THROTTLE_RELAX = 'true';
process.env.LOG_LEVEL = 'silent';
// Integration tests point MONGODB_URI at the local TEST_MONGODB_URI (set by the runner's shell env)
if (process.env.TEST_MONGODB_URI) {
  process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
}
