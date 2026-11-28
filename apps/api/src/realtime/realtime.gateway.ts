import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { PublicResolver } from '../public/public.resolver';
import { Queue } from '../queue/queue.entity';
import { User } from '../user/user.entity';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository, isUuid } from '../common/tenancy/tenant-scoped.repository';
import { isValidEntryToken, sha256Hex } from '../common/util/token';

type SocketData =
  | { kind: 'staff'; tenantId: string; userId: string; role: string; timer?: NodeJS.Timeout }
  | { kind: 'customer'; entryId: string };

const CONNECTS_PER_MINUTE = 10;

/** CORS origins are read lazily: .env is loaded by ConfigModule after this file is imported. */
const corsOrigin = (origin: string | undefined, cb: (err: Error | null, ok?: boolean) => void) => {
  const allowed = (process.env.CORS_ORIGIN || process.env.CLIENT_URL || 'http://localhost:4200')
    .split(',')
    .map((s) => s.trim());
  cb(null, !origin || allowed.includes(origin));
};

@WebSocketGateway({
  namespace: '/ws',
  cors: { origin: corsOrigin, credentials: true },
  maxHttpBufferSize: 10_000,
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly connects = new Map<string, number[]>();

  @WebSocketServer() server: Namespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly resolver: PublicResolver,
    @InjectTenantRepo(User) private readonly users: TenantScopedRepository<User>,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
  ) {}

  afterInit(server: Namespace) {
    server.use((socket, next) => {
      this.authenticate(socket).then(
        () => next(),
        () => next(new Error('unauthorized')),
      );
    });
  }

  /** 10 new connects per minute per token or user id. */
  private allowConnect(key: string): boolean {
    const now = Date.now();
    const list = (this.connects.get(key) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= CONNECTS_PER_MINUTE) {
      this.connects.set(key, list);
      return false;
    }
    list.push(now);
    this.connects.set(key, list);
    if (this.connects.size > 5000) {
      for (const [k, v] of this.connects) if (v.every((t) => now - t >= 60_000)) this.connects.delete(k);
    }
    return true;
  }

  private async authenticate(socket: Socket): Promise<void> {
    const auth = (socket.handshake.auth ?? {}) as { accessToken?: string; entryToken?: string };

    if (auth.accessToken) {
      const payload: any = await this.jwt.verifyAsync(auth.accessToken, { secret: this.config.get<string>('jwt.secret') });
      if (!this.allowConnect(`u:${payload.sub}`)) throw new Error('rate');
      const user = await this.users.findById(payload.tenantId, payload.sub);
      if (!user || !user.isActive) throw new Error('unauthorized');
      const data: SocketData = { kind: 'staff', tenantId: user.tenantId, userId: user.id, role: user.role };
      // disconnect when the access token expires; the client reconnects with a fresh one
      const ms = Math.max(payload.exp * 1000 - Date.now(), 1000);
      data.timer = setTimeout(() => socket.disconnect(true), ms);
      socket.data = data;
      return;
    }

    if (auth.entryToken && isValidEntryToken(auth.entryToken)) {
      const hash = sha256Hex(auth.entryToken);
      if (!this.allowConnect(`t:${hash.slice(0, 16)}`)) throw new Error('rate');
      const entry = await this.resolver.entryByTokenHash(hash);
      if (!entry || entry.anonymisedAt) throw new Error('unauthorized');
      socket.data = { kind: 'customer', entryId: entry.id } as SocketData;
      return;
    }
    throw new Error('unauthorized');
  }

  handleConnection(socket: Socket) {
    const data = socket.data as SocketData;
    if (data?.kind === 'customer') {
      void socket.join(`entry:${data.entryId}`); // room uses the id, never the token
    }
  }

  handleDisconnect(socket: Socket) {
    const data = socket.data as SocketData;
    if (data?.kind === 'staff' && data.timer) clearTimeout(data.timer);
  }

  @SubscribeMessage('queue:subscribe')
  async subscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: { queueId?: string }) {
    const data = socket.data as SocketData;
    if (data?.kind !== 'staff') return { ok: false, code: 'FORBIDDEN' };
    if (!body || !isUuid(body.queueId)) return { ok: false, code: 'NOT_FOUND' };
    const queue = await this.queues.findById(data.tenantId, body.queueId);
    if (!queue) return { ok: false, code: 'NOT_FOUND' };
    await socket.join(`queue:${queue.id}`);
    return { ok: true };
  }

  @SubscribeMessage('queue:unsubscribe')
  async unsubscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: { queueId?: string }) {
    const data = socket.data as SocketData;
    if (data?.kind !== 'staff') return { ok: false, code: 'FORBIDDEN' };
    if (body && isUuid(body.queueId)) await socket.leave(`queue:${body.queueId}`);
    return { ok: true };
  }
}
