import { scrubUrl } from './util/scrub-url';

/** pino-http `req` serializer: entry tokens and query strings never reach the log. */
export const reqSerializer = (req: any) => ({
  id: req.id,
  method: req.method,
  url: scrubUrl(req.url),
});

/** `res` keeps only the status code. */
export const resSerializer = (res: any) => ({ statusCode: res.statusCode });

export function buildPinoHttp(isProd: boolean, level: string) {
  return {
    transport: !isProd
      ? { target: 'pino-pretty', options: { colorize: true, singleLine: true } }
      : undefined,
    level,
    serializers: { req: reqSerializer, res: resSerializer },
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
  };
}
